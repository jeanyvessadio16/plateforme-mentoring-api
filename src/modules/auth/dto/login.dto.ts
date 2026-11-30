import { ApiProperty } from '@nestjs/swagger';
import { IsEmail, IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class LoginDto {
  @ApiProperty({ description: 'Adresse e-mail du compte', example: 'fatou.diop@example.com' })
  @IsEmail({}, { message: 'Format d’adresse e-mail invalide.' })
  @MaxLength(254)
  @IsNotEmpty()
  email: string;

  @ApiProperty({ description: 'Mot de passe', example: 'MotDePasse123!' })
  @IsString()
  @MaxLength(128)
  @IsNotEmpty()
  password: string;
}
