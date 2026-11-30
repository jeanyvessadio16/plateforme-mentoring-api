import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  MinLength,
  ValidateIf,
} from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';
import {
  MentorshipType,
  MilieuResidence,
  Sexe,
  UserRole,
} from '../../../generated/prisma/client.js';

const PUBLIC_REGISTER_ROLES = [
  UserRole.BENEFICIAIRE,
  UserRole.MENTOR,
  UserRole.EXPERT,
  UserRole.PARTENAIRE,
] as const;

export class RegisterDto {
  @ApiProperty({ description: 'Adresse e-mail unique', example: 'fatou.diop@example.com' })
  @IsEmail({}, { message: 'Format d’adresse e-mail invalide.' })
  @IsNotEmpty()
  email: string;

  @ApiProperty({
    description: 'Mot de passe sécurisé (au moins 8 caractères)',
    example: 'MotDePasse123!',
    minLength: 8,
  })
  @IsString()
  @MinLength(8, { message: 'Le mot de passe doit contenir au moins 8 caractères.' })
  @MaxLength(128, { message: 'Le mot de passe ne doit pas dépasser 128 caractères.' })
  @IsNotEmpty()
  password: string;

  @ApiProperty({ description: 'Nom de famille', example: 'Diop' })
  @IsString()
  @MaxLength(100)
  @IsNotEmpty()
  nom: string;

  @ApiProperty({ description: 'Prénom', example: 'Fatou' })
  @IsString()
  @MaxLength(100)
  @IsNotEmpty()
  prenom: string;

  @ApiPropertyOptional({ description: 'Âge de l’utilisateur', example: 24 })
  @Type(() => Number)
  @IsInt({ message: 'L’âge doit être un nombre entier.' })
  @Min(14, { message: 'L’âge minimum est de 14 ans.' })
  @Max(120, { message: 'L’âge maximum est de 120 ans.' })
  @IsOptional()
  age?: number;

  @ApiPropertyOptional({
    enum: Sexe,
    description: 'Sexe de l’utilisateur (Femme ou Homme)',
    example: Sexe.FEMME,
  })
  @IsEnum(Sexe, { message: 'Le sexe doit être FEMME ou HOMME.' })
  @IsOptional()
  sexe?: Sexe;

  @ApiPropertyOptional({
    enum: MilieuResidence,
    description: 'Milieu de résidence (Rural ou Urbain)',
    example: MilieuResidence.URBAIN,
  })
  @IsEnum(MilieuResidence, { message: 'Le milieu de résidence doit être RURAL ou URBAIN.' })
  @IsOptional()
  milieuResidence?: MilieuResidence;

  @ApiPropertyOptional({
    description: 'Situation de Handicap (SDH : Oui = true, Non = false)',
    default: false,
    example: false,
  })
  @ToBoolean()
  @IsBoolean({ message: 'La situation de handicap doit être un booléen (true/false).' })
  @IsOptional()
  situationHandicap?: boolean;

  @ApiPropertyOptional({
    description: 'Alias pour situationHandicap (SDH)',
    example: false,
  })
  @ToBoolean()
  @IsBoolean()
  @IsOptional()
  sdh?: boolean;

  @ApiPropertyOptional({ description: 'Numéro de téléphone', example: '+221770000000' })
  @IsString()
  @MaxLength(40)
  @IsOptional()
  telephone?: string;

  @ApiProperty({ description: 'Pays de résidence', example: 'Sénégal' })
  @IsString()
  @MaxLength(100)
  @IsNotEmpty()
  pays: string;

  @ApiProperty({
    enum: PUBLIC_REGISTER_ROLES,
    description: 'Type de compte / rôle souhaité',
    example: UserRole.BENEFICIAIRE,
  })
  @IsIn(PUBLIC_REGISTER_ROLES, {
    message: 'Le rôle doit être BENEFICIAIRE, MENTOR, EXPERT ou PARTENAIRE.',
  })
  role: UserRole;

  @ApiPropertyOptional({ description: 'Langue de préférence', default: 'fr', example: 'fr' })
  @IsString()
  @MaxLength(30)
  @IsOptional()
  langue?: string;

  @ApiProperty({ description: 'Acceptation des Conditions Générales d’Utilisation', example: true })
  @ToBoolean()
  @IsBoolean()
  consentCgu: boolean;

  @ApiProperty({
    description: 'Consentement au traitement des données personnelles (RGPD)',
    example: true,
  })
  @ToBoolean()
  @IsBoolean()
  consentData: boolean;

  @ApiPropertyOptional({ description: 'Fonction / poste (candidature mentor ou expert)' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  fonction?: string;

  @ApiPropertyOptional({ description: 'Organisation (candidature mentor ou expert)' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  organisation?: string;

  @ApiPropertyOptional({ description: 'Années d’expérience (candidature mentor ou expert)' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(80)
  @IsOptional()
  anneesExperience?: number;

  @ApiPropertyOptional({ description: 'Expertises déclarées', type: [String] })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  expertises?: string[];

  @ApiPropertyOptional({ description: 'Secteurs déclarés', type: [String] })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  secteurs?: string[];

  @ApiPropertyOptional({ enum: MentorshipType, description: 'Type de mentoring proposé' })
  @IsEnum(MentorshipType)
  @IsOptional()
  typesMentoring?: MentorshipType;

  @ApiPropertyOptional({ description: 'Disponibilités déclarées' })
  @IsString()
  @MaxLength(250)
  @IsOptional()
  disponibilites?: string;

  @ApiPropertyOptional({ description: 'Biographie de candidature mentor/expert' })
  @IsString()
  @MaxLength(3000)
  @IsOptional()
  biographie?: string;

  @ApiPropertyOptional({ description: 'Lien LinkedIn' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL LinkedIn invalide (http ou https requis).' },
  )
  @IsOptional()
  linkedinUrl?: string;

  @ApiPropertyOptional({ description: 'Références professionnelles' })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  references?: string;

  @ApiPropertyOptional({ description: 'CV PDF encodé en base64 (5 Mo maximum)' })
  @IsString()
  @MaxLength(8000000)
  @IsOptional()
  cvBase64?: string;

  @ApiPropertyOptional({
    description: 'URL de redirection après confirmation de l’adresse e-mail',
    example: 'https://acceent-mentoring.vercel.app/auth/callback',
  })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { message: 'URL de redirection invalide.' },
  )
  @IsOptional()
  emailRedirectTo?: string;
}
