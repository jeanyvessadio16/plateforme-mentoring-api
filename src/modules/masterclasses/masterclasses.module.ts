import { Module } from '@nestjs/common';
import { GoogleCalendarModule } from '../google-calendar/google-calendar.module.js';
import { MasterclassesController } from './masterclasses.controller.js';
import { MasterclassesService } from './masterclasses.service.js';

@Module({
  imports: [GoogleCalendarModule],
  controllers: [MasterclassesController],
  providers: [MasterclassesService],
  exports: [MasterclassesService],
})
export class MasterclassesModule {}
