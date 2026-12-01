import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  InternalServerErrorException,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { PrismaService } from '../../core/database/prisma.service.js';
import { SupabaseService } from '../../core/supabase/supabase.service.js';
import { revokeAllUserTokensNow } from '../../common/security/token-revocation.js';
import { GoogleCalendarService } from '../google-calendar/google-calendar.service.js';
import {
  AccountStatus,
  PublicProfileField,
  UserRole,
} from '../../generated/prisma/client.js';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto.js';
import { UpdateProfilePrivacyDto } from './dto/update-profile-privacy.dto.js';
import {
  ALWAYS_PRIVATE_USER_FIELDS,
  DEFAULT_PUBLIC_PROFILE_FIELDS,
  PUBLIC_PROFILE_FIELDS_CATALOG,
  normalizePublicProfileFields,
} from './constants/profile-privacy.constants.js';

const PROFILE_AVATAR_BUCKET = 'plateforme-images';
const PRIVATE_DOCUMENTS_BUCKET = 'mentor-documents';
const MAX_AVATAR_BYTES = 5 * 1024 * 1024;

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly supabaseService: SupabaseService,
    @Optional() private readonly googleCalendarService?: GoogleCalendarService,
  ) {}

  /**
   * Récupère le profil complet de l'utilisateur connecté
   */
  async getMyProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentorProfile: true,
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    return user;
  }

  /**
   * Met à jour les informations du profil utilisateur
   */
  async updateProfile(userId: string, dto: UpdateUserProfileDto) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    // Mise à jour de l'utilisateur de base
    const userUpdateData: any = {};
    if (dto.nom !== undefined) userUpdateData.nom = dto.nom;
    if (dto.prenom !== undefined) userUpdateData.prenom = dto.prenom;
    if (dto.age !== undefined) userUpdateData.age = dto.age;
    if (dto.sexe !== undefined) userUpdateData.sexe = dto.sexe;
    if (dto.milieuResidence !== undefined) userUpdateData.milieuResidence = dto.milieuResidence;
    if (dto.situationHandicap !== undefined) {
      userUpdateData.situationHandicap = dto.situationHandicap;
    } else if (dto.sdh !== undefined) {
      userUpdateData.situationHandicap = dto.sdh;
    }
    if (dto.telephone !== undefined) userUpdateData.telephone = dto.telephone;
    if (dto.pays !== undefined) userUpdateData.pays = dto.pays;

    // Mise à jour du profil détaillé
    const profileUpdateData: any = {};
    if (dto.photoUrl !== undefined) profileUpdateData.photoUrl = dto.photoUrl;
    if (dto.ville !== undefined) profileUpdateData.ville = dto.ville;
    if (dto.localisation !== undefined) profileUpdateData.localisation = dto.localisation;
    if (dto.niveauEtude !== undefined) profileUpdateData.niveauEtude = dto.niveauEtude;
    if (dto.secteurActivite !== undefined) profileUpdateData.secteurActivite = dto.secteurActivite;
    if (dto.anneesExperience !== undefined) profileUpdateData.anneesExperience = dto.anneesExperience;
    if (dto.competences !== undefined) profileUpdateData.competences = dto.competences;
    if (dto.centresInteret !== undefined) profileUpdateData.centresInteret = dto.centresInteret;
    if (dto.objectifs !== undefined) profileUpdateData.objectifs = dto.objectifs;
    if (dto.langues !== undefined) profileUpdateData.langues = dto.langues;
    if (dto.disponibilite !== undefined) profileUpdateData.disponibilite = dto.disponibilite;
    if (dto.isPublic !== undefined) profileUpdateData.isPublic = dto.isPublic;
    if (dto.publicFields !== undefined) {
      profileUpdateData.publicFields = normalizePublicProfileFields(
        dto.publicFields,
      );
    }

    const profileCreateData = {
      competences: [],
      centresInteret: [],
      objectifs: [],
      langues: [],
      isPublic: true,
      publicFields: [...DEFAULT_PUBLIC_PROFILE_FIELDS],
      ...profileUpdateData,
    };

    return this.prisma.user.update({
      where: { id: userId },
      data: {
        ...userUpdateData,
        profile: {
          upsert: {
            create: profileCreateData,
            update: profileUpdateData,
          },
        },
      },
      include: {
        profile: true,
        mentorProfile: true,
      },
    });
  }

  /**
   * Récupère la configuration de confidentialité du profil public de l'utilisateur connecté (F02)
   */
  async getPrivacySettings(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        profile: {
          select: {
            isPublic: true,
            publicFields: true,
          },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const isPublic = user.profile?.isPublic ?? true;
    const publicFields = normalizePublicProfileFields(
      user.profile?.publicFields ?? DEFAULT_PUBLIC_PROFILE_FIELDS,
    );

    return {
      userId: user.id,
      isPublic,
      publicFields,
      availableFields: PUBLIC_PROFILE_FIELDS_CATALOG,
      alwaysPrivateFields: ALWAYS_PRIVATE_USER_FIELDS,
    };
  }

  /**
   * Met à jour l'interrupteur global `isPublic` et/ou la sélection de champs publics `publicFields` (F02)
   */
  async updatePrivacySettings(userId: string, dto: UpdateProfilePrivacyDto) {
    if (dto.isPublic === undefined && dto.publicFields === undefined) {
      throw new BadRequestException(
        'Veuillez fournir au moins un paramètre de confidentialité (isPublic ou publicFields).',
      );
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const normalizedFields =
      dto.publicFields !== undefined
        ? normalizePublicProfileFields(dto.publicFields)
        : undefined;

    const updatedProfile = await this.prisma.userProfile.upsert({
      where: { userId },
      create: {
        userId,
        competences: [],
        centresInteret: [],
        objectifs: [],
        langues: [],
        isPublic: dto.isPublic ?? true,
        publicFields: normalizedFields ?? [...DEFAULT_PUBLIC_PROFILE_FIELDS],
      },
      update: {
        ...(dto.isPublic !== undefined ? { isPublic: dto.isPublic } : {}),
        ...(normalizedFields !== undefined
          ? { publicFields: normalizedFields }
          : {}),
      },
    });

    return {
      message: 'Paramètres de confidentialité mis à jour avec succès.',
      userId: user.id,
      isPublic: updatedProfile.isPublic,
      publicFields: normalizePublicProfileFields(
        updatedProfile.publicFields ?? DEFAULT_PUBLIC_PROFILE_FIELDS,
      ),
      availableFields: PUBLIC_PROFILE_FIELDS_CATALOG,
      alwaysPrivateFields: ALWAYS_PRIVATE_USER_FIELDS,
    };
  }

  private detectImageFormat(buffer: Buffer): { mimeType: string; ext: string } | null {
    if (
      buffer.length >= 3 &&
      buffer[0] === 0xff &&
      buffer[1] === 0xd8 &&
      buffer[2] === 0xff
    ) {
      return { mimeType: 'image/jpeg', ext: 'jpg' };
    }
    if (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47 &&
      buffer[4] === 0x0d &&
      buffer[5] === 0x0a &&
      buffer[6] === 0x1a &&
      buffer[7] === 0x0a
    ) {
      return { mimeType: 'image/png', ext: 'png' };
    }
    if (
      buffer.length >= 12 &&
      buffer[0] === 0x52 &&
      buffer[1] === 0x49 &&
      buffer[2] === 0x46 &&
      buffer[3] === 0x46 &&
      buffer[8] === 0x57 &&
      buffer[9] === 0x45 &&
      buffer[10] === 0x42 &&
      buffer[11] === 0x50
    ) {
      return { mimeType: 'image/webp', ext: 'webp' };
    }
    return null;
  }

  private extractOwnedAvatarStoragePath(
    publicUrl: string | null | undefined,
    userId: string,
  ): string | null {
    const supabaseUrl = this.supabaseService.getSupabaseUrl();
    if (!publicUrl || !supabaseUrl || !userId) {
      return null;
    }

    const baseUrl = supabaseUrl.replace(/\/+$/, '');
    const prefix = `${baseUrl}/storage/v1/object/public/${PROFILE_AVATAR_BUCKET}/`;
    if (!publicUrl.startsWith(prefix)) {
      return null;
    }

    const relativePath = decodeURIComponent(
      publicUrl.slice(prefix.length).split('?')[0],
    );
    if (!relativePath.startsWith(`avatars/${userId}/`)) {
      return null;
    }
    return relativePath;
  }

  async uploadAvatar(userId: string, base64Data: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentorProfile: true,
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const cleaned = base64Data.replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '').trim();
    if (!cleaned) {
      throw new BadRequestException('Le fichier sélectionné est vide.');
    }

    const buffer = Buffer.from(cleaned, 'base64');
    if (buffer.length === 0) {
      throw new BadRequestException('Le fichier sélectionné est vide.');
    }
    if (buffer.length > MAX_AVATAR_BYTES) {
      throw new BadRequestException('La photo ne doit pas dépasser 5 Mo.');
    }

    const detected = this.detectImageFormat(buffer);
    if (!detected) {
      throw new BadRequestException(
        'Format non supporté. Veuillez choisir une image JPG, PNG ou WEBP.',
      );
    }

    const storagePath = `avatars/${userId}/avatar-${Date.now()}.${detected.ext}`;
    const publicUrl = await this.supabaseService.uploadFile(
      PROFILE_AVATAR_BUCKET,
      storagePath,
      buffer,
      detected.mimeType,
    );

    try {
      await this.prisma.userProfile.upsert({
        where: { userId },
        create: {
          userId,
          photoUrl: publicUrl,
          competences: [],
          centresInteret: [],
          objectifs: [],
          langues: [],
          isPublic: true,
          publicFields: [...DEFAULT_PUBLIC_PROFILE_FIELDS],
        },
        update: {
          photoUrl: publicUrl,
        },
      });

      if (user.mentorProfile) {
        await this.prisma.mentorProfile.update({
          where: { userId },
          data: { photoUrl: publicUrl },
        });
      }
    } catch (err) {
      await this.supabaseService.removeFile(PROFILE_AVATAR_BUCKET, storagePath);
      throw err;
    }

    const oldPath = this.extractOwnedAvatarStoragePath(user.profile?.photoUrl, userId);
    if (oldPath && oldPath !== storagePath) {
      await this.supabaseService.removeFile(PROFILE_AVATAR_BUCKET, oldPath);
    }

    return {
      photoUrl: publicUrl,
      message: 'Photo de profil mise à jour avec succès.',
    };
  }

  async deleteAvatar(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentorProfile: true,
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    if (user.profile) {
      await this.prisma.userProfile.update({
        where: { userId },
        data: { photoUrl: null },
      });
    }

    if (user.mentorProfile) {
      await this.prisma.mentorProfile.update({
        where: { userId },
        data: { photoUrl: null },
      });
    }

    const oldPath = this.extractOwnedAvatarStoragePath(user.profile?.photoUrl, userId);
    if (oldPath) {
      await this.supabaseService.removeFile(PROFILE_AVATAR_BUCKET, oldPath);
    }

    return {
      photoUrl: null,
      message: 'Photo de profil supprimée.',
    };
  }

  /**
   * Récupère le profil public d'un utilisateur en ne retournant que les informations
   * explicitement autorisées par l'utilisateur (`isPublic` + `publicFields` — Règle F02 / RGPD)
   */
  async getPublicProfile(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentorProfile: true,
      },
    });

    if (
      !user ||
      !user.profile ||
      (user.statutCompte && user.statutCompte !== AccountStatus.ACTIVE)
    ) {
      throw new NotFoundException('Profil introuvable.');
    }

    if (!user.profile.isPublic) {
      throw new ForbiddenException('Ce profil est privé.');
    }

    const allowedFields = new Set<PublicProfileField>(
      user.profile.publicFields ?? DEFAULT_PUBLIC_PROFILE_FIELDS,
    );
    const has = (field: PublicProfileField) => allowedFields.has(field);

    const trimmedNom = (user.nom ?? '').trim();
    const publicNom = has(PublicProfileField.NOM_COMPLET)
      ? trimmedNom
      : trimmedNom
        ? `${trimmedNom.charAt(0)}.`
        : '';

    const filteredProfile = {
      photoUrl: has(PublicProfileField.PHOTO)
        ? (user.profile.photoUrl ?? null)
        : null,
      ville: has(PublicProfileField.VILLE)
        ? (user.profile.ville ?? null)
        : null,
      localisation: has(PublicProfileField.LOCALISATION)
        ? (user.profile.localisation ?? null)
        : null,
      niveauEtude: has(PublicProfileField.NIVEAU_ETUDE)
        ? (user.profile.niveauEtude ?? null)
        : null,
      secteurActivite: has(PublicProfileField.SECTEUR_ACTIVITE)
        ? (user.profile.secteurActivite ?? null)
        : null,
      anneesExperience: has(PublicProfileField.ANNEES_EXPERIENCE)
        ? user.profile.anneesExperience
        : null,
      competences: has(PublicProfileField.COMPETENCES)
        ? user.profile.competences
        : [],
      centresInteret: has(PublicProfileField.CENTRES_INTERET)
        ? user.profile.centresInteret
        : [],
      objectifs: has(PublicProfileField.OBJECTIFS)
        ? user.profile.objectifs
        : [],
      langues: has(PublicProfileField.LANGUES) ? user.profile.langues : [],
      disponibilite: has(PublicProfileField.DISPONIBILITE)
        ? (user.profile.disponibilite ?? null)
        : null,
    };

    const isActiveMentorOrExpert =
      (user.role === UserRole.MENTOR || user.role === UserRole.EXPERT) &&
      Boolean(user.mentorProfile) &&
      user.mentorProfile?.statutValidation === AccountStatus.ACTIVE;

    const publicMentorProfile =
      isActiveMentorOrExpert && user.mentorProfile
        ? {
            id: user.mentorProfile.id,
            fonction: user.mentorProfile.fonction,
            organisation: user.mentorProfile.organisation,
            anneesExperience: has(PublicProfileField.ANNEES_EXPERIENCE)
              ? user.mentorProfile.anneesExperience
              : null,
            expertises: has(PublicProfileField.COMPETENCES)
              ? user.mentorProfile.expertises
              : [],
            secteurs: has(PublicProfileField.SECTEUR_ACTIVITE)
              ? user.mentorProfile.secteurs
              : [],
            langues: has(PublicProfileField.LANGUES)
              ? user.mentorProfile.langues
              : [],
            disponibilites: has(PublicProfileField.DISPONIBILITE)
              ? (user.mentorProfile.disponibilites ?? null)
              : null,
            photoUrl: has(PublicProfileField.PHOTO)
              ? (user.mentorProfile.photoUrl ?? null)
              : null,
            biographie: user.mentorProfile.biographie,
            linkedinUrl: user.mentorProfile.linkedinUrl ?? null,
            isAvailable: user.mentorProfile.isAvailable,
          }
        : null;

    return {
      id: user.id,
      prenom: user.prenom,
      nom: publicNom,
      pays: has(PublicProfileField.PAYS) ? user.pays : null,
      role: user.role,
      createdAt: user.createdAt,
      publicFields: normalizePublicProfileFields(Array.from(allowedFields)),
      ...filteredProfile,
      profile: filteredProfile,
      mentorProfile: publicMentorProfile,
    };
  }

  private extractSupabaseStorageRef(
    urlOrPath: string | null | undefined,
    defaultBucket?: string,
  ): { bucket: string; path: string } | null {
    if (!urlOrPath) {
      return null;
    }
    const trimmed = urlOrPath.trim();
    if (!trimmed) {
      return null;
    }

    if (/^https?:\/\//i.test(trimmed)) {
      const supabaseUrl = this.supabaseService.getSupabaseUrl()?.replace(/\/+$/, '');
      if (supabaseUrl && !trimmed.startsWith(`${supabaseUrl}/storage/v1/object/`)) {
        return null;
      }

      const match = trimmed.match(
        /\/storage\/v1\/object\/(?:public|sign|authenticated)\/([^/?#]+)\/([^?#]+)/,
      );
      if (!match) {
        return null;
      }

      const bucket = decodeURIComponent(match[1]);
      const path = decodeURIComponent(match[2]).replace(/^\/+/, '');
      if (!bucket || !path || path.split('/').includes('..')) {
        return null;
      }
      return { bucket, path };
    }

    if (!defaultBucket) {
      return null;
    }

    const cleanPath = trimmed.split('?')[0].replace(/^\/+/, '');
    if (!cleanPath || cleanPath.split('/').includes('..')) {
      return null;
    }

    return { bucket: defaultBucket, path: cleanPath };
  }

  private addBucketPath(
    bucketMap: Map<string, Set<string>>,
    ref: { bucket: string; path: string } | null,
  ): void {
    if (!ref) {
      return;
    }
    let set = bucketMap.get(ref.bucket);
    if (!set) {
      set = new Set<string>();
      bucketMap.set(ref.bucket, set);
    }
    set.add(ref.path);
  }

  private addOwnedBucketPath(
    bucketMap: Map<string, Set<string>>,
    ref: { bucket: string; path: string } | null,
    expectedBucket: string,
    allowedPrefix: string,
  ): void {
    if (!ref || ref.bucket !== expectedBucket) {
      return;
    }
    const normalizedPrefix = allowedPrefix.replace(/^\/+|\/+$/g, '') + '/';
    if (!ref.path.startsWith(normalizedPrefix)) {
      return;
    }
    this.addBucketPath(bucketMap, ref);
  }

  /**
   * Suppression de compte, documents stockés (avatar, CV, pièces jointes, ressources)
   * et données personnelles en cascade (Droit à l'oubli RGPD)
   */
  async deleteAccount(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: {
        id: true,
        supabaseUid: true,
        profile: { select: { photoUrl: true } },
        mentorProfile: { select: { id: true, photoUrl: true, cvUrl: true } },
        conversations1: {
          select: {
            id: true,
            messages: { select: { attachments: { select: { fileUrl: true } } } },
          },
        },
        conversations2: {
          select: {
            id: true,
            messages: { select: { attachments: { select: { fileUrl: true } } } },
          },
        },
        messagesSent: {
          select: { attachments: { select: { fileUrl: true } } },
        },
        programsAsMentor: {
          select: { resources: { select: { url: true } } },
        },
        programsAsMentee: {
          select: { resources: { select: { url: true } } },
        },
        sessionsAsMentor: {
          select: { imageUrl: true },
        },
        sessionsAsMentee: {
          select: { imageUrl: true },
        },
        masterclassesCreated: {
          select: { imageUrl: true },
        },
        googleCalendarAccount: {
          select: { id: true },
        },
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    const bucketPaths = new Map<string, Set<string>>();

    // 1. Collecter uniquement les fichiers appartenant strictement à l'utilisateur supprimé
    // (protection contre la suppression arbitraire de fichiers tiers via URL injectée)
    this.addOwnedBucketPath(
      bucketPaths,
      this.extractSupabaseStorageRef(user.profile?.photoUrl, PROFILE_AVATAR_BUCKET),
      PROFILE_AVATAR_BUCKET,
      `avatars/${userId}`,
    );
    this.addOwnedBucketPath(
      bucketPaths,
      this.extractSupabaseStorageRef(
        user.mentorProfile?.photoUrl,
        PROFILE_AVATAR_BUCKET,
      ),
      PROFILE_AVATAR_BUCKET,
      `avatars/${userId}`,
    );
    this.addOwnedBucketPath(
      bucketPaths,
      this.extractSupabaseStorageRef(
        user.mentorProfile?.cvUrl,
        PRIVATE_DOCUMENTS_BUCKET,
      ),
      PRIVATE_DOCUMENTS_BUCKET,
      `cvs/${userId}`,
    );

    const conversationIds = new Set<string>();
    for (const conv of [...user.conversations1, ...user.conversations2]) {
      conversationIds.add(conv.id);
      for (const msg of conv.messages) {
        for (const att of msg.attachments) {
          this.addOwnedBucketPath(
            bucketPaths,
            this.extractSupabaseStorageRef(att.fileUrl, PRIVATE_DOCUMENTS_BUCKET),
            PRIVATE_DOCUMENTS_BUCKET,
            `messages/${conv.id}`,
          );
        }
      }
    }

    for (const msg of user.messagesSent) {
      for (const att of msg.attachments) {
        const ref = this.extractSupabaseStorageRef(
          att.fileUrl,
          PRIVATE_DOCUMENTS_BUCKET,
        );
        if (ref && ref.bucket === PRIVATE_DOCUMENTS_BUCKET) {
          const matchConv = ref.path.match(/^messages\/([^/]+)\//);
          if (matchConv && conversationIds.has(matchConv[1])) {
            this.addBucketPath(bucketPaths, ref);
          }
        }
      }
    }

    // Ne purger que les ressources pédagogiques des programmes dont l'utilisateur est le MENTOR
    // (et jamais les ressources partagées côté mentee ni des chemins hors `resources/`)
    for (const prog of user.programsAsMentor ?? []) {
      for (const res of prog.resources) {
        this.addOwnedBucketPath(
          bucketPaths,
          this.extractSupabaseStorageRef(res.url),
          PRIVATE_DOCUMENTS_BUCKET,
          'resources',
        );
      }
    }

    // Ne purger que les visuels des sessions animées en tant que mentor
    for (const sess of user.sessionsAsMentor ?? []) {
      this.addOwnedBucketPath(
        bucketPaths,
        this.extractSupabaseStorageRef(sess.imageUrl, PROFILE_AVATAR_BUCKET),
        PROFILE_AVATAR_BUCKET,
        `sessions/${userId}`,
      );
    }

    for (const mc of user.masterclassesCreated ?? []) {
      this.addOwnedBucketPath(
        bucketPaths,
        this.extractSupabaseStorageRef(mc.imageUrl, PROFILE_AVATAR_BUCKET),
        PROFILE_AVATAR_BUCKET,
        `masterclasses/${userId}`,
      );
    }

    // 2. Révoquer immédiatement les jetons JWT, Google Agenda puis supprimer l'identité Supabase Auth
    if (user.supabaseUid) {
      revokeAllUserTokensNow(user.supabaseUid);
    }
    if (user.googleCalendarAccount && this.googleCalendarService) {
      await this.googleCalendarService.disconnect(userId).catch(() => null);
    }

    if (user.supabaseUid) {
      const adminClient = this.supabaseService.getAdminClient();
      const { error } = await adminClient.auth.admin.deleteUser(user.supabaseUid);
      if (error && error.code !== 'user_not_found' && !error.message?.toLowerCase().includes('not found')) {
        this.logger.error(`Échec suppression Supabase Auth (${user.supabaseUid}): ${error.message}`);
        throw new InternalServerErrorException(
          'Impossible de supprimer le compte dans le service d’authentification.',
        );
      }
    }

    // 3. Supprimer les signalements visant cet utilisateur puis supprimer définitivement le compte et toutes ses entités relationnelles en base PostgreSQL (ON DELETE CASCADE)
    const targetIds = [userId, ...(user.mentorProfile?.id ? [user.mentorProfile.id] : [])];
    await this.prisma.report.deleteMany({
      where: {
        OR: [{ reportedUserId: userId }, { targetId: { in: targetIds } }],
      },
    });

    await this.prisma.user.delete({
      where: { id: userId },
    });

    // 4. Lister également les dossiers dédiés dans Supabase Storage (avatars, CV, visuels sessions/masterclasses, conversations) pour purger tout fichier résiduel
    const [
      avatarFolderPaths,
      sessionVisualPaths,
      masterclassVisualPaths,
      cvFolderPaths,
      ...convFolderLists
    ] = await Promise.all([
      this.supabaseService.listFolderPaths(PROFILE_AVATAR_BUCKET, `avatars/${userId}`),
      this.supabaseService.listFolderPaths(PROFILE_AVATAR_BUCKET, `sessions/${userId}`),
      this.supabaseService.listFolderPaths(
        PROFILE_AVATAR_BUCKET,
        `masterclasses/${userId}`,
      ),
      this.supabaseService.listFolderPaths(PRIVATE_DOCUMENTS_BUCKET, `cvs/${userId}`),
      ...Array.from(conversationIds).map((convId) =>
        this.supabaseService.listFolderPaths(
          PRIVATE_DOCUMENTS_BUCKET,
          `messages/${convId}`,
        ),
      ),
    ]);

    for (const p of [
      ...avatarFolderPaths,
      ...sessionVisualPaths,
      ...masterclassVisualPaths,
    ]) {
      this.addBucketPath(bucketPaths, { bucket: PROFILE_AVATAR_BUCKET, path: p });
    }
    for (const p of cvFolderPaths) {
      this.addBucketPath(bucketPaths, { bucket: PRIVATE_DOCUMENTS_BUCKET, path: p });
    }
    for (const list of convFolderLists) {
      for (const p of list) {
        this.addBucketPath(bucketPaths, { bucket: PRIVATE_DOCUMENTS_BUCKET, path: p });
      }
    }

    // 5. Purger tous les fichiers collectés dans chaque bucket Supabase Storage
    await Promise.all(
      Array.from(bucketPaths.entries()).map(([bucket, paths]) =>
        this.supabaseService.removeFilesBestEffort(bucket, Array.from(paths)),
      ),
    );

    return {
      message:
        'Compte et documents associés supprimés avec succès conformément aux règles de protection des données.',
    };
  }

  /**
   * Export complet des données personnelles de l'utilisateur connecté (RGPD)
   */
  async exportMyData(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: true,
        mentorProfile: true,
        diagnostic: true,
        matchingResults: true,
        mentorshipRequestsSent: true,
        mentorshipRequestsReceived: true,
        programsAsMentee: {
          include: { goals: true, tasks: true, resources: true, comments: true },
        },
        programsAsMentor: {
          include: { goals: true, tasks: true, resources: true, comments: true },
        },
        programComments: true,
        availabilitySlots: true,
        sessionsAsMentee: true,
        sessionsAsMentor: true,
        messagesSent: {
          include: { attachments: true },
        },
        masterclassRegistrations: {
          include: {
            masterclass: {
              select: {
                id: true,
                titre: true,
                intervenant: true,
                categorie: true,
                dateSession: true,
                duree: true,
                statut: true,
              },
            },
          },
        },
        favoriteOpportunities: {
          include: { opportunity: true },
        },
        googleCalendarAccount: {
          select: {
            googleEmail: true,
            calendarId: true,
            isSyncActive: true,
            createdAt: true,
            updatedAt: true,
          },
        },
        notifications: true,
        reportsMade: true,
      },
    });

    if (!user) {
      throw new NotFoundException('Utilisateur introuvable.');
    }

    return {
      exportedAt: new Date().toISOString(),
      user,
    };
  }
}
