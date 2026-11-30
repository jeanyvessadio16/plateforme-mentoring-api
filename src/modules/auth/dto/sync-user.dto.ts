import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';
import { MilieuResidence, Sexe, UserRole } from '../../../generated/prisma/client.js';

const PUBLIC_REGISTER_ROLES = [
  UserRole.BENEFICIAIRE,
  UserRole.MENTOR,
  UserRole.EXPERT,
  UserRole.PARTENAIRE,
] as const;

export class SyncUserDto {
  @ApiProperty({ description: 'Nom de famille de l’utilisateur', example: 'Diop' })
  @IsString()
  @MaxLength(100)
  @IsNotEmpty()
  nom: string;

  @ApiProperty({ description: 'Prénom de l’utilisateur', example: 'Fatou' })
  @IsString()
  @MaxLength(100)
  @IsNotEmpty()
  prenom: string;

  @ApiPropertyOptional({ description: 'Âge de l’utilisateur', example: 24 })
  @Type(() => Number)
  @IsInt()
  @Min(14)
  @Max(120)
  @IsOptional()
  age?: number;

  @ApiPropertyOptional({
    enum: Sexe,
    description: 'Sexe (Femme ou Homme)',
    example: Sexe.FEMME,
  })
  @IsEnum(Sexe)
  @IsOptional()
  sexe?: Sexe;

  @ApiPropertyOptional({
    enum: MilieuResidence,
    description: 'Milieu de résidence (Rural ou Urbain)',
    example: MilieuResidence.URBAIN,
  })
  @IsEnum(MilieuResidence)
  @IsOptional()
  milieuResidence?: MilieuResidence;

  @ApiPropertyOptional({
    description: 'Situation de Handicap (SDH : Oui = true, Non = false)',
    default: false,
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
    description: 'Consentement pour le traitement des données personnelles (RGPD)',
    example: true,
  })
  @ToBoolean()
  @IsBoolean()
  consentData: boolean;
}
