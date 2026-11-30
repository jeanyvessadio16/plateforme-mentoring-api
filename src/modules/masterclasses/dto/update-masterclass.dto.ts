import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsDateString,
  IsEnum,
  IsInt,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { MasterclassStatus } from '../../../generated/prisma/client.js';

export class UpdateMasterclassDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(200)
  @IsOptional()
  titre?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(150)
  @IsOptional()
  intervenant?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(3000)
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(100)
  @IsOptional()
  categorie?: string;

  @ApiPropertyOptional()
  @IsDateString()
  @IsOptional()
  dateSession?: string;

  @ApiPropertyOptional({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  duree?: number;

  @ApiPropertyOptional({ description: 'URL du visuel (chaîne vide pour supprimer le visuel)' })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsOptional()
  imageUrl?: string | null;

  @ApiPropertyOptional({ description: 'Nouveau visuel encodé en base64 (JPG, PNG, WEBP <= 5 Mo)' })
  @IsString()
  @MaxLength(8000000)
  @IsOptional()
  imageBase64?: string;

  @ApiPropertyOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsOptional()
  lienLive?: string;

  @ApiPropertyOptional()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsOptional()
  lienReplay?: string;

  @ApiPropertyOptional({ enum: MasterclassStatus })
  @IsEnum(MasterclassStatus)
  @IsOptional()
  statut?: MasterclassStatus;

  @ApiPropertyOptional({ minimum: 1 })
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @IsOptional()
  maxParticipants?: number;
}
