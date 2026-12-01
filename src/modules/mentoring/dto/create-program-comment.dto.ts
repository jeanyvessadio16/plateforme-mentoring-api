import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsNotEmpty, IsOptional, IsString, MaxLength } from 'class-validator';

export class CreateProgramCommentDto {
  @ApiProperty({ description: 'Contenu du commentaire de suivi (F08)' })
  @IsString()
  @IsNotEmpty()
  @MaxLength(2000)
  content: string;

  @ApiPropertyOptional({ description: 'ID optionnel de l’objectif associé' })
  @IsString()
  @MaxLength(64)
  @IsOptional()
  goalId?: string;

  @ApiPropertyOptional({ description: 'ID optionnel de la tâche associée' })
  @IsString()
  @MaxLength(64)
  @IsOptional()
  taskId?: string;
}
