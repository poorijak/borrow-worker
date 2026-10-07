import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { MailService } from './mail.service';

@Processor('mail')
export class MailProcessor extends WorkerHost {
  private readonly logger = new Logger(MailProcessor.name);

  constructor(private readonly mailService: MailService) {
    super();
  }

  async process(job: Job<{ requestId: string }>): Promise<any> {
    const { requestId } = job.data;
    this.logger.log(
      `Processing job ${job.id} (${job.name}) for requestId: ${requestId}`,
    );

    return this.mailService.sendBorrowRequest(requestId);
  }
}
