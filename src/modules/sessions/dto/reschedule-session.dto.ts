import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsDateString,
  IsOptional,
  IsString,
  IsUrl,
  MaxLength,
  ValidateIf,
} from 'class-validator';

export class RescheduleSessionDto {
  @ApiProperty({ description: 'Nouvelle date de début (ISO 8601)' })
  @IsDateString()
  dateDebut: string;

  @ApiProperty({ description: 'Nouvelle date de fin (ISO 8601)' })
  @IsDateString()
  dateFin: string;

  @ApiPropertyOptional({ description: 'URL du visuel de la session (http/https)' })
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

  @ApiPropertyOptional({ description: 'Nouveau lien de visioconférence (http/https)' })
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsOptional()
  meetingUrl?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  notes?: string;
}
