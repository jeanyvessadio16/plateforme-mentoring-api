import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEmail, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';

const ALLOWED_OTP_TYPES = [
  'signup',
  'recovery',
  'magiclink',
  'email_change',
  'invite',
  'email',
] as const;

export class VerifyOtpDto {
  @ApiPropertyOptional({
    description: 'Adresse e-mail associée au code OTP',
    example: 'fatou.diop@example.com',
  })
  @IsEmail({}, { message: 'Format d’adresse e-mail invalide.' })
  @MaxLength(254)
  @IsOptional()
  email?: string;

  @ApiPropertyOptional({
    description: 'Code de vérification OTP reçu par e-mail ou SMS',
    example: '123456',
  })
  @IsString()
  @MaxLength(64)
  @IsOptional()
  token?: string;

  @ApiPropertyOptional({
    description: 'Jeton token_hash reçu dans le lien de confirmation e-mail',
  })
  @IsString()
  @MaxLength(512)
  @IsOptional()
  tokenHash?: string;

  @ApiPropertyOptional({
    description: 'Type d’opération de vérification',
    enum: ALLOWED_OTP_TYPES,
  })
  @IsString()
  @IsIn(ALLOWED_OTP_TYPES)
  @IsOptional()
  type?: (typeof ALLOWED_OTP_TYPES)[number];
}
