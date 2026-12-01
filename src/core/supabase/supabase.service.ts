import { randomUUID } from 'node:crypto';
import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const PUBLIC_IMAGES_BUCKET = 'plateforme-images';
export const PRIVATE_DOCUMENTS_BUCKET = 'mentor-documents';
const MAX_PUBLIC_IMAGE_BYTES = 5 * 1024 * 1024;
const MAX_PRIVATE_PDF_BYTES = 5 * 1024 * 1024;

const NOOP_AUTH_STORAGE = {
  getItem: () => null,
  setItem: () => {},
  removeItem: () => {},
};

@Injectable()
export class SupabaseService {
  private readonly logger = new Logger(SupabaseService.name);
  private readonly supabaseUrl: string;
  private readonly publishableKey: string;
  private client: SupabaseClient;
  private adminClient: SupabaseClient;

  constructor(private readonly configService: ConfigService) {
    const url = this.configService.get<string>('SUPABASE_URL')?.trim() || '';
    const secretKey =
      this.configService.get<string>('SUPABASE_SECRET_KEY')?.trim() || '';
    const publishableKey =
      this.configService.get<string>('SUPABASE_PUBLISHABLE_KEY')?.trim() || '';

    this.supabaseUrl = url;
    this.publishableKey = publishableKey;

    if (!url || !secretKey || !publishableKey) {
      this.logger.warn(
        'Configuration Supabase incomplète (SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY ou SUPABASE_SECRET_KEY manquante).',
      );
    }

    // Client public sans persistance ni stockage mémoire partagé entre requêtes
    this.client = createClient(url, publishableKey || 'missing-publishable-key', {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storage: NOOP_AUTH_STORAGE,
      },
    });

    // Client admin (service_role) pour la gestion avancée des utilisateurs et du stockage
    this.adminClient = createClient(url, secretKey || 'missing-secret-key', {
      auth: {
        persistSession: false,
        autoRefreshToken: false,
        detectSessionInUrl: false,
        storage: NOOP_AUTH_STORAGE,
      },
    });
  }

  /**
   * Crée un client Supabase éphémère isolé pour une opération d'authentification utilisateur
   * afin d'éviter toute contamination de session entre requêtes HTTP concurrentes.
   */
  createEphemeralClient(): SupabaseClient {
    return createClient(
      this.supabaseUrl,
      this.publishableKey || 'missing-publishable-key',
      {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
          storage: NOOP_AUTH_STORAGE,
        },
      },
    );
  }

  /**
   * Retourne le client Supabase standard (avec clé publique)
   */
  getClient(): SupabaseClient {
    return this.client;
  }

  /**
   * Retourne le client Supabase administrateur (avec clé secrète service_role)
   */
  getAdminClient(): SupabaseClient {
    return this.adminClient;
  }

  getSupabaseUrl(): string {
    return this.configService.get<string>('SUPABASE_URL') || '';
  }

  /**
   * Upload privé dans un bucket non public (retourne le chemin relatif)
   */
  async uploadPrivateFile(
    bucket: string,
    path: string,
    fileBuffer: Buffer,
    contentType: string,
  ): Promise<string> {
    const { error } = await this.adminClient.storage
      .from(bucket)
      .upload(path, fileBuffer, {
        contentType,
        cacheControl: '3600',
        upsert: false,
      });

    if (error) {
      this.logger.error(`Erreur d'upload privé vers Supabase Storage: ${error.message}`);
      throw error;
    }

    return path;
  }

  /**
   * Helper pour uploader un fichier vers un bucket Supabase Storage
   */
  async uploadFile(
    bucket: string,
    path: string,
    fileBuffer: Buffer,
    contentType: string,
  ): Promise<string> {
    const { error } = await this.adminClient.storage
      .from(bucket)
      .upload(path, fileBuffer, {
        contentType,
        upsert: true,
      });

    if (error) {
      this.logger.error(`Erreur d'upload vers Supabase Storage: ${error.message}`);
      throw error;
    }

    const { data } = this.adminClient.storage.from(bucket).getPublicUrl(path);
    return data.publicUrl;
  }

  /**
   * Génère une URL signée temporaire pour un fichier stocké dans un bucket privé
   */
  async createSignedUrl(
    bucket: string,
    path: string,
    expiresInSeconds = 3600,
  ): Promise<string | null> {
    if (!path) {
      return null;
    }

    const { data, error } = await this.adminClient.storage
      .from(bucket)
      .createSignedUrl(path, expiresInSeconds);

    if (error || !data?.signedUrl) {
      this.logger.warn(
        `Impossible de signer le document (${bucket}/${path}): ${error?.message || 'URL vide'}`,
      );
      return null;
    }

    return data.signedUrl;
  }

  /**
   * Supprimer un fichier d'un bucket
   */
  async deleteFile(bucket: string, paths: string[]): Promise<void> {
    const { error } = await this.adminClient.storage.from(bucket).remove(paths);
    if (error) {
      this.logger.error(`Erreur de suppression dans Supabase Storage: ${error.message}`);
      throw error;
    }
  }

  /**
   * Suppression best-effort d'un fichier dans un bucket sans interrompre le flux
   */
  async removeFile(bucket: string, path: string): Promise<void> {
    if (!path) {
      return;
    }
    const { error } = await this.adminClient.storage.from(bucket).remove([path]);
    if (error) {
      this.logger.warn(`Suppression best-effort échouée (${bucket}/${path}): ${error.message}`);
    }
  }

  /**
   * Liste les chemins de fichiers présents dans un dossier d'un bucket Supabase Storage
   */
  async listFolderPaths(bucket: string, folderPrefix: string): Promise<string[]> {
    const normalizedPrefix = folderPrefix.replace(/^\/+|\/+$/g, '');
    if (!normalizedPrefix) {
      return [];
    }

    const { data, error } = await this.adminClient.storage
      .from(bucket)
      .list(normalizedPrefix, { limit: 1000 });

    if (error || !data) {
      if (error) {
        this.logger.warn(
          `Impossible de lister les fichiers (${bucket}/${normalizedPrefix}): ${error.message}`,
        );
      }
      return [];
    }

    return data
      .filter((item) => Boolean(item.name) && item.name !== '.emptyFolderPlaceholder' && item.id !== null)
      .map((item) => `${normalizedPrefix}/${item.name}`);
  }

  /**
   * Suppression best-effort par lot de plusieurs fichiers d'un même bucket
   */
  async removeFilesBestEffort(bucket: string, paths: string[]): Promise<number> {
    const uniquePaths = Array.from(
      new Set(paths.map((p) => p.trim()).filter(Boolean)),
    );
    if (uniquePaths.length === 0) {
      return 0;
    }

    let removedCount = 0;
    const chunkSize = 100;
    for (let i = 0; i < uniquePaths.length; i += chunkSize) {
      const chunk = uniquePaths.slice(i, i + chunkSize);
      const { error } = await this.adminClient.storage.from(bucket).remove(chunk);
      if (error) {
        this.logger.warn(
          `Suppression par lot partiellement échouée (${bucket}, ${chunk.length} fichier(s)): ${error.message}`,
        );
      } else {
        removedCount += chunk.length;
      }
    }

    return removedCount;
  }

  private detectValidImageSignature(
    buffer: Buffer,
  ): { mimeType: string; ext: string } | null {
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

  /**
   * Valide les octets magiques (JPG, PNG, WEBP <= 5 Mo) et téléverse le visuel dans `plateforme-images`
   */
  async uploadValidatedPublicImage(
    base64Data: string,
    folderPrefix: string,
  ): Promise<string> {
    const cleaned = base64Data
      .replace(/^data:image\/[a-z0-9.+-]+;base64,/i, '')
      .trim();
    if (!cleaned) {
      throw new BadRequestException('Le fichier visuel sélectionné est vide.');
    }

    const buffer = Buffer.from(cleaned, 'base64');
    if (buffer.length === 0) {
      throw new BadRequestException('Le fichier visuel sélectionné est vide.');
    }
    if (buffer.length > MAX_PUBLIC_IMAGE_BYTES) {
      throw new BadRequestException('Le visuel ne doit pas dépasser 5 Mo.');
    }

    const detected = this.detectValidImageSignature(buffer);
    if (!detected) {
      throw new BadRequestException(
        'Format non supporté. Veuillez téléverser une image JPG, PNG ou WEBP.',
      );
    }

    const safePrefix = folderPrefix.replace(/^\/+|\/+$/g, '');
    const storagePath = `${safePrefix}/${randomUUID()}.${detected.ext}`;
    return this.uploadFile(
      PUBLIC_IMAGES_BUCKET,
      storagePath,
      buffer,
      detected.mimeType,
    );
  }

  /**
   * Supprime best-effort une image hébergée dans `plateforme-images` sous un préfixe autorisé
   */
  async removeOwnedPublicImageBestEffort(
    publicUrl: string | null | undefined,
    allowedPrefix: string,
  ): Promise<void> {
    const supabaseUrl = this.getSupabaseUrl()?.replace(/\/+$/, '');
    if (!publicUrl || !supabaseUrl) {
      return;
    }

    const baseMarker = `${supabaseUrl}/storage/v1/object/public/${PUBLIC_IMAGES_BUCKET}/`;
    if (!publicUrl.startsWith(baseMarker)) {
      return;
    }

    const relativePath = decodeURIComponent(
      publicUrl.slice(baseMarker.length).split('?')[0],
    ).replace(/^\/+/, '');
    const normalizedAllowed = allowedPrefix.replace(/^\/+|\/+$/g, '') + '/';

    if (
      !relativePath ||
      relativePath.split('/').includes('..') ||
      !relativePath.startsWith(normalizedAllowed)
    ) {
      return;
    }

    await this.removeFile(PUBLIC_IMAGES_BUCKET, relativePath);
  }

  /**
   * Valide les octets magiques (%PDF-, <= 5 Mo) et téléverse le document PDF dans `mentor-documents`
   */
  async uploadValidatedPrivatePdf(
    base64Data: string,
    folderPrefix: string,
  ): Promise<string> {
    const cleaned = base64Data
      .replace(/^data:application\/pdf;base64,/i, '')
      .trim();
    if (!cleaned) {
      throw new BadRequestException('Le document PDF sélectionné est vide.');
    }

    const buffer = Buffer.from(cleaned, 'base64');
    if (buffer.length < 5) {
      throw new BadRequestException('Le document PDF sélectionné est vide ou invalide.');
    }
    if (buffer.length > MAX_PRIVATE_PDF_BYTES) {
      throw new BadRequestException('Le CV PDF ne doit pas dépasser 5 Mo.');
    }

    const isPdf =
      buffer[0] === 0x25 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x44 &&
      buffer[3] === 0x46 &&
      buffer[4] === 0x2d;
    if (!isPdf) {
      throw new BadRequestException(
        'Format non supporté. Veuillez téléverser un document PDF valide.',
      );
    }

    const safePrefix = folderPrefix.replace(/^\/+|\/+$/g, '');
    const storagePath = `${safePrefix}/cv-${randomUUID()}.pdf`;
    return this.uploadPrivateFile(
      PRIVATE_DOCUMENTS_BUCKET,
      storagePath,
      buffer,
      'application/pdf',
    );
  }

  /**
   * Supprime best-effort un document privé dans `mentor-documents` uniquement s'il appartient au préfixe autorisé
   */
  async removeOwnedPrivateDocumentBestEffort(
    storedPathOrUrl: string | null | undefined,
    allowedPrefix: string,
  ): Promise<void> {
    if (!storedPathOrUrl) {
      return;
    }

    let candidatePath = storedPathOrUrl.trim();
    if (/^https?:\/\//i.test(candidatePath)) {
      const supabaseUrl = this.getSupabaseUrl()?.replace(/\/+$/, '');
      if (!supabaseUrl) {
        return;
      }
      const markers = [
        `${supabaseUrl}/storage/v1/object/sign/${PRIVATE_DOCUMENTS_BUCKET}/`,
        `${supabaseUrl}/storage/v1/object/authenticated/${PRIVATE_DOCUMENTS_BUCKET}/`,
        `${supabaseUrl}/storage/v1/object/public/${PRIVATE_DOCUMENTS_BUCKET}/`,
      ];
      const matchedMarker = markers.find((m) => candidatePath.startsWith(m));
      if (!matchedMarker) {
        return;
      }
      candidatePath = decodeURIComponent(
        candidatePath.slice(matchedMarker.length).split('?')[0],
      );
    }

    const relativePath = candidatePath.replace(/^\/+/, '');
    const normalizedAllowed = allowedPrefix.replace(/^\/+|\/+$/g, '') + '/';

    if (
      !relativePath ||
      relativePath.split('/').includes('..') ||
      !relativePath.startsWith(normalizedAllowed)
    ) {
      return;
    }

    await this.removeFile(PRIVATE_DOCUMENTS_BUCKET, relativePath);
  }
}
