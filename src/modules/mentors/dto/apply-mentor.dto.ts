import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsEnum,
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsString,
  IsUrl,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { MentorshipType } from '../../../generated/prisma/client.js';

export class ApplyMentorDto {
  @ApiProperty({ description: 'Fonction ou poste actuel', example: 'Directrice Financière' })
  @IsString()
  @MaxLength(150)
  @IsNotEmpty()
  fonction: string;

  @ApiProperty({ description: 'Entreprise ou organisation', example: 'Sonatel' })
  @IsString()
  @MaxLength(150)
  @IsNotEmpty()
  organisation: string;

  @ApiProperty({ description: 'Années d’expérience professionnelle', example: 8 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(80)
  anneesExperience: number;

  @ApiProperty({
    description: 'Domaines d’expertises clés',
    type: [String],
    example: ['Finance', 'Levée de fonds', 'Comptabilité'],
  })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  expertises: string[];

  @ApiProperty({
    description: 'Secteurs d’activité cibles',
    type: [String],
    example: ['Fintech', 'Agribusiness'],
  })
  @IsArray()
  @ArrayMaxSize(30)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  secteurs: string[];

  @ApiProperty({
    description: 'Langues de travail',
    type: [String],
    example: ['Français', 'Wolof', 'Anglais'],
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(50, { each: true })
  langues: string[];

  @ApiProperty({
    description: 'Publics accompagnés de préférence',
    type: [String],
    example: ['Femmes entrepreneures', 'Jeunes diplômés'],
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsString({ each: true })
  @MaxLength(100, { each: true })
  publicsAccompagnes: string[];

  @ApiProperty({
    enum: MentorshipType,
    description: 'Type d’accompagnement proposé',
    default: MentorshipType.INDIVIDUEL,
  })
  @IsEnum(MentorshipType)
  typesMentoring: MentorshipType;

  @ApiPropertyOptional({
    description: 'Disponibilités estimées (ex: 2h par mois, samedis matins)',
    example: '2 heures par mois',
  })
  @IsString()
  @IsOptional()
  disponibilites?: string;

  @ApiProperty({
    description: 'Courte biographie ou présentation de votre parcours',
    example: 'Passionnée par l’accompagnement des jeunes porteurs de projet en Afrique de l’Ouest...',
  })
  @IsString()
  @IsNotEmpty()
  biographie: string;

  @ApiPropertyOptional({ description: 'URL de la photo de profil' })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL invalide (http ou https requis).' },
  )
  @IsOptional()
  photoUrl?: string;

  @ApiPropertyOptional({ description: 'URL du CV ou document justificatif' })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL invalide (http ou https requis).' },
  )
  @IsOptional()
  cvUrl?: string;

  @ApiPropertyOptional({ description: 'CV PDF encodé en Base64 (<= 5 Mo)' })
  @IsString()
  @MaxLength(8000000)
  @IsOptional()
  cvBase64?: string;

  @ApiPropertyOptional({ description: 'URL du profil LinkedIn' })
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true },
    { message: 'URL invalide (http ou https requis).' },
  )
  @IsOptional()
  linkedinUrl?: string;

  @ApiPropertyOptional({ description: 'Références professionnelles ou liens LinkedIn' })
  @IsString()
  @IsOptional()
  references?: string;
}
