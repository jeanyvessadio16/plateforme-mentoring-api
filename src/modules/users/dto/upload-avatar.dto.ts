import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UploadAvatarDto {
  @ApiProperty({
    description: 'Image encodée en base64 ou Data URI (JPG, PNG ou WEBP, max 5 Mo)',
  })
  @IsString()
  @MaxLength(8000000)
  @IsNotEmpty({ message: 'Les données de l’image sont obligatoires.' })
  base64Data: string;
}
