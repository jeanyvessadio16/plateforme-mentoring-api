import {
  Body,
  Controller,
  Delete,
  Get,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { CurrentUser } from '../../common/decorators/current-user.decorator.js';
import { GoogleCalendarService } from './google-calendar.service.js';
import { GoogleAuthUrlQueryDto } from './dto/google-auth-url-query.dto.js';
import { ExchangeGoogleCodeDto } from './dto/exchange-google-code.dto.js';

@ApiTags('Google Agenda & Meet')
@ApiBearerAuth('JWT-auth')
@Controller('google-calendar')
export class GoogleCalendarController {
  constructor(private readonly googleCalendarService: GoogleCalendarService) {}

  @Get('status')
  @ApiOperation({
    summary: 'F09 - Consulter le statut de connexion Google Agenda de l’utilisateur',
  })
  async getStatus(@CurrentUser('id') userId: string) {
    return this.googleCalendarService.getConnectionStatus(userId);
  }

  @Get('auth-url')
  @ApiOperation({
    summary: 'F09 - Générer l’URL d’autorisation OAuth 2.0 Google Agenda (avec état anti-CSRF)',
  })
  async getAuthUrl(
    @CurrentUser('id') userId: string,
    @Query() query: GoogleAuthUrlQueryDto,
  ) {
    return this.googleCalendarService.generateAuthUrl(userId, query);
  }

  @Post('callback')
  @ApiOperation({
    summary: 'F09 - Échanger le code OAuth Google contre des jetons et activer la synchronisation',
  })
  async handleCallback(
    @CurrentUser('id') userId: string,
    @Body() dto: ExchangeGoogleCodeDto,
  ) {
    return this.googleCalendarService.exchangeCodeForTokens(userId, dto);
  }

  @Post('sync')
  @ApiOperation({
    summary: 'F09 - Synchroniser manuellement les sessions à venir vers Google Agenda (+ Google Meet)',
  })
  async syncUpcoming(@CurrentUser('id') userId: string) {
    return this.googleCalendarService.syncExistingUpcomingSessions(userId);
  }

  @Delete('disconnect')
  @ApiOperation({
    summary: 'F09 - Déconnecter Google Agenda et révoquer les jetons OAuth enregistrés',
  })
  async disconnect(@CurrentUser('id') userId: string) {
    return this.googleCalendarService.disconnect(userId);
  }
}
