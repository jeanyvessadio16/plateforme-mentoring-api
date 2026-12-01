import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class UploadMentorCvDto {
  @ApiProperty({
    description: 'Fichier CV PDF encodé en Base64 (<= 5 Mo)',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(8000000)
  cvBase64: string;
}
