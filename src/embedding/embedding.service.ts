import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'node:crypto';
import { EmbeddingModel } from '@prisma/client';

export interface EmbeddingContext {
  jobId?: string;
  documentId: string;
  chunkIndex: number;
  pageStart: number;
  pageEnd: number;
}

@Injectable()
export class EmbeddingService {
  private readonly logger = new Logger(EmbeddingService.name);
  private inFlight = 0;
  constructor(private readonly config: ConfigService) {}

  async jinaEmbedding(
    content: string,
    context?: EmbeddingContext,
    embeddingModel: EmbeddingModel = EmbeddingModel.JINA_EMBEDDINGS_V4,
  ): Promise<number[]> {
    const apikey = this.config.getOrThrow<string>('JINA_API_KEY');
    const baseUrl = 'https://api.jina.ai/v1/embeddings';

    const traceId = randomUUID();
    const startedAt = Date.now();
    let res: Response | undefined;
    let outcome = 'error';
    this.logger.log({
      event: 'JINA_START',
      service: 'worker',
      traceId,
      ...context,
      startedAt: new Date(startedAt).toISOString(),
      inFlight: ++this.inFlight,
    });
    try {
      res = await fetch(baseUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apikey}`,
        },
        body: JSON.stringify({
          model:
            embeddingModel === EmbeddingModel.JINA_EMBEDDINGS_V4
              ? 'jina-embeddings-v4'
              : 'jina-clip-v2',
          ...(embeddingModel === EmbeddingModel.JINA_EMBEDDINGS_V4
            ? { task: 'retrieval.passage' }
            : {}),
          input: [content.trim()],
          dimensions: 1024,
          embedding_type: 'float',
          normalized: true,
          truncate: false,
        }),
        signal: AbortSignal.timeout(60_000),
      });

      if (!res.ok) {
        throw new Error(`Jina API ${res.status}: ${await res.text()}`);
      }
      const body: unknown = await res.json();
      const data: unknown =
        body && typeof body === 'object' && 'data' in body
          ? body.data
          : undefined;
      const first: unknown = Array.isArray(data) ? data[0] : undefined;
      const embedding: unknown =
        first && typeof first === 'object' && 'embedding' in first
          ? first.embedding
          : undefined;

      if (
        !Array.isArray(embedding) ||
        embedding.length !== 1024 ||
        !Array.from(embedding).every(
          (value) => typeof value === 'number' && Number.isFinite(value),
        )
      ) {
        throw new Error('Jina ต้องคืน embedding เป็นตัวเลขครบ 1024 ค่า');
      }
      outcome = 'success';
      return embedding as number[];
    } finally {
      this.logger.log({
        event: 'JINA_END',
        service: 'worker',
        traceId,
        ...context,
        outcome,
        status: res?.status ?? null,
        upstreamRequestId: res?.headers.get('x-request-id') ?? null,
        durationMs: Date.now() - startedAt,
        inFlight: --this.inFlight,
      });
    }
  }
}
