import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsIn, IsOptional, IsString, MaxLength } from 'class-validator';
import { AccountStatus, UserRole } from '../../../generated/prisma/client.js';

export class ExportQueryDto {
  @ApiPropertyOptional({ enum: ['csv', 'xlsx', 'pdf'], default: 'xlsx' })
  @IsIn(['csv', 'xlsx', 'pdf'])
  @IsOptional()
  format?: 'csv' | 'xlsx' | 'pdf' = 'xlsx';

  @ApiPropertyOptional({ enum: UserRole, description: 'Filtrer par rôle utilisateur' })
  @IsEnum(UserRole)
  @IsOptional()
  role?: UserRole;

  @ApiPropertyOptional({ enum: AccountStatus, description: 'Filtrer par statut de compte' })
  @IsEnum(AccountStatus)
  @IsOptional()
  status?: AccountStatus;

  @ApiPropertyOptional({
    enum: ['FEMMES', 'RURAL', 'SDH'],
    description: 'Filtre inclusion optionnel (FEMMES, RURAL, SDH)',
  })
  @IsIn(['FEMMES', 'RURAL', 'SDH'])
  @IsOptional()
  inclusion?: 'FEMMES' | 'RURAL' | 'SDH';

  @ApiPropertyOptional({ description: 'Recherche textuelle optionnelle' })
  @IsString()
  @MaxLength(120)
  @IsOptional()
  search?: string;
}
