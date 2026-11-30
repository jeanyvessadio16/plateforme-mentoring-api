import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import { UsersService } from './users.service.js';
import { UpdateUserProfileDto } from './dto/update-user-profile.dto.js';
import { UpdateProfilePrivacyDto } from './dto/update-profile-privacy.dto.js';
import { UploadAvatarDto } from './dto/upload-avatar.dto.js';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { Public } from '../../common/decorators/public.decorator.js';

@ApiTags('Utilisateurs & Profils')
@ApiBearerAuth('JWT-auth')
@Controller('users')
export class UsersController {
  constructor(private readonly usersService: UsersService) {}

  @Get('me')
  @ApiOperation({ summary: 'Consulter mon profil complet' })
  @ApiResponse({ status: 200, description: 'Profil récupéré.' })
  async getMyProfile(@CurrentUser('id') userId: string) {
    return this.usersService.getMyProfile(userId);
  }

  @Patch('me')
  @ApiOperation({
    summary:
      'Modifier mon profil utilisateur (informations personnelles, parcours et visibilité publique)',
  })
  @ApiResponse({ status: 200, description: 'Profil mis à jour.' })
  async updateMyProfile(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateUserProfileDto,
  ) {
    return this.usersService.updateProfile(userId, dto);
  }

  @Get('me/privacy')
  @ApiOperation({
    summary:
      'Consulter mes paramètres de confidentialité et la liste des champs configurables pour mon profil public (F02)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Retourne `isPublic`, `publicFields`, le catalogue `availableFields` et la liste `alwaysPrivateFields`.',
  })
  async getMyPrivacySettings(@CurrentUser('id') userId: string) {
    return this.usersService.getPrivacySettings(userId);
  }

  @Patch('me/privacy')
  @ApiOperation({
    summary:
      'Choisir quelles informations de mon profil sont visibles publiquement (`isPublic` + `publicFields` — F02)',
  })
  @ApiResponse({
    status: 200,
    description: 'Paramètres de confidentialité mis à jour avec succès.',
  })
  @ApiResponse({
    status: 400,
    description: 'Paramètres invalides ou champ non autorisé.',
  })
  async updateMyPrivacySettings(
    @CurrentUser('id') userId: string,
    @Body() dto: UpdateProfilePrivacyDto,
  ) {
    return this.usersService.updatePrivacySettings(userId, dto);
  }

  @Post('me/avatar')
  @ApiOperation({ summary: 'Téléverser ou remplacer ma photo de profil' })
  @ApiResponse({ status: 201, description: 'Photo de profil mise à jour.' })
  async uploadAvatar(
    @CurrentUser('id') userId: string,
    @Body() dto: UploadAvatarDto,
  ) {
    return this.usersService.uploadAvatar(userId, dto.base64Data);
  }

  @Delete('me/avatar')
  @ApiOperation({ summary: 'Supprimer ma photo de profil' })
  @ApiResponse({ status: 200, description: 'Photo de profil supprimée.' })
  async deleteAvatar(@CurrentUser('id') userId: string) {
    return this.usersService.deleteAvatar(userId);
  }

  @Get('me/export')
  @ApiOperation({ summary: 'Exporter toutes mes données personnelles (RGPD)' })
  @ApiResponse({ status: 200, description: 'Export JSON complet des données utilisateur.' })
  async exportMyData(@CurrentUser('id') userId: string) {
    return this.usersService.exportMyData(userId);
  }

  @Public()
  @Get(':id/public')
  @ApiOperation({
    summary:
      'Consulter le profil public d’un utilisateur (filtré selon `isPublic` et `publicFields` — F02)',
  })
  @ApiParam({ name: 'id', description: 'Identifiant UUID de l’utilisateur' })
  @ApiResponse({
    status: 200,
    description:
      'Données publiques autorisées par l’utilisateur (à plat et sous `profile` / `mentorProfile`).',
  })
  @ApiResponse({ status: 403, description: 'Ce profil est privé.' })
  @ApiResponse({ status: 404, description: 'Profil introuvable ou compte non actif.' })
  async getPublicProfile(@Param('id') userId: string) {
    return this.usersService.getPublicProfile(userId);
  }

  @Delete('me')
  @ApiOperation({
    summary:
      'Supprimer mon compte et purger tous mes documents : photo, CV, pièces jointes (RGPD / Droit à l’oubli)',
  })
  @ApiResponse({
    status: 200,
    description:
      'Compte, données relationnelles PostgreSQL et fichiers Supabase Storage supprimés.',
  })
  async deleteAccount(@CurrentUser('id') userId: string) {
    return this.usersService.deleteAccount(userId);
  }
}
