import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsOptional, IsString, MaxLength } from 'class-validator';

export class GoogleAuthUrlQueryDto {
  @ApiPropertyOptional({
    description: 'Chemin interne vers lequel rediriger après connexion Google Agenda',
    example: '/mentor/calendar',
  })
  @IsOptional()
  @IsString()
  @MaxLength(200)
  returnTo?: string;

  @ApiPropertyOptional({
    description: 'URI de callback OAuth autorisée (doit figurer dans la liste blanche)',
    example: 'http://localhost:3000/api/calendar/callback',
  })
  @IsOptional()
  @IsString()
  @MaxLength(300)
  redirectUri?: string;
}
