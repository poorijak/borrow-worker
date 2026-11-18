import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { RagProcessor } from './rag.prcessor';
import { R2Module } from '../cloudflare/r2.module';
import { PdfService } from '../pdf/pdf.service';
import { DocumentService } from '../document/document.service';
import { ChunkingService } from '../chunking/chunking.service';
import { TokenizerService } from '../tokenizer/tokenizer.service';
import { EmbeddingService } from '../embedding/embedding.service';

@Module({
  imports: [
    R2Module,
    BullModule.registerQueue({
      name: 'document-rag',
    }),
  ],
  providers: [
    RagProcessor,
    PdfService,
    DocumentService,
    ChunkingService,
    TokenizerService,
    EmbeddingService,
  ],
})
export class RagEngineModule {}
