import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DocumentService } from '../document/document.service';

@Processor('document-rag')
export class RagProcessor extends WorkerHost {
  private readonly logger = new Logger(RagProcessor.name);

  constructor(private readonly documentService: DocumentService) {
    super();
  }

  async process(job: Job<{ documentId: string }>) {
    await job.updateProgress(0);

    const { documentId } = job.data;
    this.logger.log(
      `Processing job ${job.id} (${job.name}) for documentId: ${documentId}`,
    );
    return this.documentService.processDocument(
      documentId,
      async (percent) => {
        await job.updateProgress(percent);
      },
      job.id,
    );
  }
}
