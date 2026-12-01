import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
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
import { MentorshipType } from '../../../generated/prisma/client.js';

export class UpdateMentorProfileDto {
  @ApiPropertyOptional({ description: 'Fonction ou poste actuel' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  fonction?: string;

  @ApiPropertyOptional({ description: 'Entreprise ou organisation' })
  @IsString()
  @MaxLength(150)
  @IsOptional()
  organisation?: string;

  @ApiPropertyOptional({ description: 'Années d’expérience professionnelle' })
  @Type(() => Number)
  @IsInt()
  @Min(0)
  @Max(80)
  @IsOptional()
  anneesExperience?: number;

  @ApiPropertyOptional({ description: 'Domaines d’expertises clés', type: [String] })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  expertises?: string[];

  @ApiPropertyOptional({ description: 'Secteurs d’activité cibles', type: [String] })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  secteurs?: string[];

  @ApiPropertyOptional({ description: 'Langues de travail', type: [String] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  @IsOptional()
  langues?: string[];

  @ApiPropertyOptional({ description: 'Publics accompagnés', type: [String] })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  @IsOptional()
  publicsAccompagnes?: string[];

  @ApiPropertyOptional({ enum: MentorshipType, description: 'Type d’accompagnement proposé' })
  @IsEnum(MentorshipType)
  @IsOptional()
  typesMentoring?: MentorshipType;

  @ApiPropertyOptional({ description: 'Disponibilités déclarées' })
  @IsString()
  @MaxLength(250)
  @IsOptional()
  disponibilites?: string;

  @ApiPropertyOptional({ description: 'Biographie / présentation du parcours' })
  @IsString()
  @MaxLength(3000)
  @IsOptional()
  biographie?: string;

  @ApiPropertyOptional({ description: 'URL de la photo de profil' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL de photo invalide (http ou https requis).' },
  )
  @IsOptional()
  photoUrl?: string;

  @ApiPropertyOptional({ description: 'URL du profil LinkedIn' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL LinkedIn invalide (http ou https requis).' },
  )
  @IsOptional()
  linkedinUrl?: string;

  @ApiPropertyOptional({ description: 'URL du CV externe (ou null / vide pour retirer)' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL de CV invalide (http ou https requis).' },
  )
  @IsOptional()
  cvUrl?: string | null;

  @ApiPropertyOptional({ description: 'Nouveau CV PDF encodé en Base64 (<= 5 Mo)' })
  @IsString()
  @MaxLength(8000000)
  @IsOptional()
  cvBase64?: string;

  @ApiPropertyOptional({ description: 'Références professionnelles' })
  @IsString()
  @MaxLength(1000)
  @IsOptional()
  references?: string;
}
