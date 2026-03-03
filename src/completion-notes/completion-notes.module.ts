import { Module } from '@nestjs/common'
import { CompletionNotesController } from './completion-notes.controller'
import { CompletionNotesService } from './completion-notes.service'
import { CompletionNotesStore } from './completion-notes.store'

@Module({
  controllers: [CompletionNotesController],
  providers: [CompletionNotesService, CompletionNotesStore],
})
export class CompletionNotesModule {}
