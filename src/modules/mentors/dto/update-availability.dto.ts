import { ApiProperty } from '@nestjs/swagger';
import { IsBoolean } from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';

export class UpdateAvailabilityDto {
  @ApiProperty({
    description: 'État de disponibilité du mentor (permet de suspendre temporairement les demandes)',
    example: true,
  })
  @ToBoolean()
  @IsBoolean()
  isAvailable: boolean;
}
