import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, IsUrl, MaxLength, ValidateIf } from 'class-validator';

export class UpdateSessionVisualDto {
  @ApiPropertyOptional({
    description: 'URL externe du visuel (ou null / chaîne vide pour supprimer le visuel)',
  })
  @ValidateIf((_, v) => v !== null && v !== undefined && v !== '')
  @IsString()
  @IsUrl({ protocols: ['http', 'https'], require_protocol: true })
  @IsOptional()
  imageUrl?: string | null;

  @ApiPropertyOptional({
    description: 'Image encodée en base64 (JPG, PNG ou WEBP <= 5 Mo)',
  })
  @IsString()
  @MaxLength(8000000)
  @IsOptional()
  imageBase64?: string;
}
