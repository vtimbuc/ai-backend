import { Module } from '@nestjs/common'
import { DocumentsModule } from '../documents/documents.module'
import { AppointmentNotesController } from './appointment-notes.controller'
import { AppointmentNotesService } from './appointment-notes.service'
import { AppointmentNotesStore } from './appointment-notes.store'

@Module({
  imports: [DocumentsModule],
  controllers: [AppointmentNotesController],
  providers: [AppointmentNotesService, AppointmentNotesStore],
})
export class AppointmentNotesModule {}
