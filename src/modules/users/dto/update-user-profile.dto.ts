import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';
import {
  MilieuResidence,
  PublicProfileField,
  Sexe,
} from '../../../generated/prisma/client.js';
import { DEFAULT_PUBLIC_PROFILE_FIELDS } from '../constants/profile-privacy.constants.js';

export class UpdateUserProfileDto {
  @ApiPropertyOptional({ description: 'Nom de famille' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  nom?: string;

  @ApiPropertyOptional({ description: 'Prénom' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  prenom?: string;

  @ApiPropertyOptional({ description: 'Âge de l’utilisateur', example: 25 })
  @Type(() => Number)
  @IsInt()
  @Min(14)
  @Max(120)
  @IsOptional()
  age?: number;

  @ApiPropertyOptional({
    enum: Sexe,
    description: 'Sexe (FEMME ou HOMME)',
    example: Sexe.FEMME,
  })
  @IsEnum(Sexe)
  @IsOptional()
  sexe?: Sexe;

  @ApiPropertyOptional({
    enum: MilieuResidence,
    description: 'Milieu de résidence (RURAL ou URBAIN)',
    example: MilieuResidence.URBAIN,
  })
  @IsEnum(MilieuResidence)
  @IsOptional()
  milieuResidence?: MilieuResidence;

  @ApiPropertyOptional({
    description: 'Situation de Handicap (SDH : Oui = true, Non = false)',
    example: false,
  })
  @ToBoolean()
  @IsBoolean()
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

  @ApiPropertyOptional({ description: 'Numéro de téléphone' })
  @IsString()
  @MaxLength(40)
  @IsOptional()
  telephone?: string;

  @ApiPropertyOptional({ description: 'Pays de résidence' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  pays?: string;

  @ApiPropertyOptional({ description: 'URL de la photo de profil' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL de photo invalide (http ou https requis).' },
  )
  @IsOptional()
  photoUrl?: string;

  @ApiPropertyOptional({ description: 'Ville de résidence' })
  @IsString()
  @MaxLength(100)
  @IsOptional()
  ville?: string;

  @ApiPropertyOptional({ description: 'Localisation précise / quartier' })
  @IsString()
  @MaxLength(200)
  @IsOptional()
  localisation?: string;

  @ApiPropertyOptional({ description: 'Niveau d’études ou diplôme' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  niveauEtude?: string;

  @ApiPropertyOptional({ description: 'Secteur d’activité' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  secteurActivite?: string;

  @ApiPropertyOptional({ description: 'Années d’expérience professionnelle' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(80)
  @IsOptional()
  anneesExperience?: number;

  @ApiPropertyOptional({ description: 'Liste des compétences clés', type: [String] })
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  competences?: string[];

  @ApiPropertyOptional({ description: 'Centres d’intérêt', type: [String] })
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  centresInteret?: string[];

  @ApiPropertyOptional({ description: 'Objectifs professionnels', type: [String] })
  @IsArray()
  @ArrayMaxSize(40)
  @IsString({ each: true })
  @MaxLength(150, { each: true })
  @IsOptional()
  objectifs?: string[];

  @ApiPropertyOptional({ description: 'Langues parlées', type: [String] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @IsOptional()
  langues?: string[];

  @ApiPropertyOptional({ description: 'Disponibilité (ex: temps partiel, soirs)' })
  @IsString()
  @MaxLength(250)
  @IsOptional()
  disponibilite?: string;

  @ApiPropertyOptional({
    description: 'Rendre le profil visible publiquement (Règle RGPD / Confidentialité)',
    default: true,
  })
  @ToBoolean()
  @IsBoolean()
  @IsOptional()
  isPublic?: boolean;

  @ApiPropertyOptional({
    description:
      'Liste des champs du profil F02 rendus visibles sur le profil public lorsque `isPublic` vaut `true`.',
    enum: PublicProfileField,
    isArray: true,
    example: DEFAULT_PUBLIC_PROFILE_FIELDS,
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(PublicProfileField, {
    each: true,
    message:
      'Chaque champ sélectionné doit appartenir à la liste des champs publics autorisés (PublicProfileField).',
  })
  @IsOptional()
  publicFields?: PublicProfileField[];
}
