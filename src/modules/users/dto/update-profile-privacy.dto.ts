import { ApiPropertyOptional } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsOptional,
} from 'class-validator';
import { ToBoolean } from '../../../common/decorators/to-boolean.decorator.js';
import { PublicProfileField } from '../../../generated/prisma/client.js';
import { DEFAULT_PUBLIC_PROFILE_FIELDS } from '../constants/profile-privacy.constants.js';

export class UpdateProfilePrivacyDto {
  @ApiPropertyOptional({
    description:
      'Interrupteur global : autoriser ou interdire la consultation du profil public (`false` masque intégralement le profil avec un code HTTP 403).',
    example: true,
  })
  @ToBoolean()
  @IsBoolean()
  @IsOptional()
  isPublic?: boolean;

  @ApiPropertyOptional({
    description:
      'Liste exacte des informations du profil F02 rendues publiques lorsque `isPublic` vaut `true`. Les données sensibles (e-mail, téléphone, âge, sexe, milieu de résidence, situation de handicap, CV, références) restent toujours privées.',
    enum: PublicProfileField,
    isArray: true,
    example: DEFAULT_PUBLIC_PROFILE_FIELDS,
  })
  @IsArray()
  @ArrayMaxSize(20)
  @IsEnum(PublicProfileField, {
    each: true,
    message:
      'Chaque champ sélectionné doit appartenir à la liste des champs publics autorisés (PublicProfileField).',
  })
  @IsOptional()
  publicFields?: PublicProfileField[];
}
