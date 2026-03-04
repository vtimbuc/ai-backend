import { Module } from '@nestjs/common'
import { ConfigModule } from '@nestjs/config'
import { AppController } from './app.controller'
import { AppService } from './app.service'
import { CompletionNotesModule } from './completion-notes/completion-notes.module'
import { DocumentsModule } from './documents/documents.module'
import { AppointmentNotesModule } from './appointment-notes/appointment-notes.module'

@Module({
  imports: [
    ConfigModule.forRoot(),
    CompletionNotesModule,
    DocumentsModule,
    AppointmentNotesModule,
  ],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
