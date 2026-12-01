import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsOptional, IsString, IsUrl, MaxLength } from 'class-validator';
import { ResourceType } from '../../../generated/prisma/client.js';

export class CreateMasterclassResourceDto {
  @ApiProperty({ description: 'Titre du support ou de la ressource pédagogique (F11)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(250)
  titre: string;

  @ApiPropertyOptional({ enum: ResourceType, default: ResourceType.DOCUMENT })
  @IsEnum(ResourceType)
  @IsOptional()
  type?: ResourceType = ResourceType.DOCUMENT;

  @ApiProperty({ description: 'URL de la ressource (http/https)' })
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsNotEmpty()
  url: string;
}
