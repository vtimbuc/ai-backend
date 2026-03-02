import { Module } from '@nestjs/common'
import { CompletionNotesController } from './completion-notes.controller'
import { CompletionNotesService } from './completion-notes.service'

@Module({
  controllers: [CompletionNotesController],
  providers: [CompletionNotesService],
})
export class CompletionNotesModule {}
