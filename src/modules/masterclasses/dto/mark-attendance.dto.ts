import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';

export class MarkAttendanceDto {
  @ApiProperty({ description: 'Présence confirmée à la masterclass' })
  @ToBoolean()
  @IsBoolean()
  attended: boolean;
}
