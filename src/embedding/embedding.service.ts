import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class EmbeddingService {
  constructor(private readonly config: ConfigService) {}

  async jinaEmbedding(content: string): Promise<number[]> {
    const apikey = this.config.getOrThrow<string>('JINA_API_KEY');
    const baseUrl = 'https://api.jina.ai/v1/embeddings';

    const res = await fetch(baseUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apikey}`,
      },
      body: JSON.stringify({
        model: 'jina-embeddings-v4',
        input: [content.trim()],
        task: 'retrieval.passage',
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
    return embedding as number[];
  }
}
