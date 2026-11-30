import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsBoolean, IsDateString, IsOptional, IsString, MaxLength } from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';

export class UpdateGoalDto {
  @ApiPropertyOptional()
  @IsString()
  @MaxLength(250)
  @IsOptional()
  titre?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(2000)
  @IsOptional()
  description?: string;

  @ApiPropertyOptional()
  @IsString()
  @MaxLength(500)
  @IsOptional()
  indicateurs?: string;

  @ApiPropertyOptional({ description: 'Échéance (ISO 8601)' })
  @IsDateString()
  @IsOptional()
  echeance?: string;

  @ApiPropertyOptional()
  @ToBoolean()
  @IsBoolean()
  @IsOptional()
  isCompleted?: boolean;
}
