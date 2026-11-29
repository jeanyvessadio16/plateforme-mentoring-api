import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsEmail,
  IsNotEmpty,
  IsOptional,
  IsUrl,
  ValidateIf,
} from 'class-validator';

export class ForgotPasswordDto {
  @ApiProperty({
    description: 'Adresse e-mail du compte pour la récupération du mot de passe',
    example: 'fatou.diop@example.com',
  })
  @IsEmail({}, { message: 'Format d’adresse e-mail invalide.' })
  @IsNotEmpty()
  email: string;

  @ApiPropertyOptional({
    description: 'URL de redirection vers l’application front-end pour réinitialiser le mot de passe',
    example: 'https://acceent-mentoring.vercel.app/reset-password',
  })
  @ValidateIf((_, v) => typeof v === 'string' && v.trim().length > 0)
  @IsUrl(
    { protocols: ['http', 'https'], require_protocol: true, require_tld: false },
    { message: 'URL de redirection invalide.' },
  )
  @IsOptional()
  redirectTo?: string;
}
