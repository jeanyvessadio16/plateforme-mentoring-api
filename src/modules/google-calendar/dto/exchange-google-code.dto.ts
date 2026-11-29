import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString, MaxLength } from 'class-validator';

export class ExchangeGoogleCodeDto {
  @ApiProperty({
    description: 'Code d’autorisation OAuth 2.0 renvoyé par Google',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2048)
  code!: string;

  @ApiProperty({
    description: 'Jeton d’état signé anti-CSRF généré lors de /google-calendar/auth-url',
  })
  @IsString()
  @IsNotEmpty()
  @MaxLength(4096)
  state!: string;
}
