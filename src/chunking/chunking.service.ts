import { ConflictException, Injectable } from '@nestjs/common';
import { TokenizerService } from '../tokenizer/tokenizer.service';

export interface ChunkPage {
  pageNumber: number;
  text: string;
}

export interface DocumentChunk {
  chunkIndex: number;
  content: string;
  pageStart: number;
  pageEnd: number;
  tokenCount: number;
}

@Injectable()
export class ChunkingService {
  constructor(readonly tokenizer: TokenizerService) {}

  async chunkPages(
    pages: ChunkPage[],
    chunkSize: number = 512,
    overlapSize: number = 64,
  ): Promise<DocumentChunk[]> {
    if (!Number.isSafeInteger(chunkSize) || chunkSize <= 0) {
      throw new ConflictException('chunkSize ต้องเป็นจำนวนเต็มที่มากกว่า 0');
    }
    if (
      !Number.isSafeInteger(overlapSize) ||
      overlapSize < 0 ||
      overlapSize >= chunkSize
    ) {
      throw new ConflictException(
        'overlapSize ต้องเป็นจำนวนเต็มตั้งแต่ 0 และน้อยกว่า chunkSize',
      );
    }

    const tokenIds: number[] = [];
    const tokenPages: number[] = [];
    let previousPage = 0;

    for (const page of pages) {
      if (
        !Number.isSafeInteger(page.pageNumber) ||
        page.pageNumber <= previousPage
      ) {
        throw new ConflictException(
          'pageNumber ต้องเป็นจำนวนเต็มบวกเรียงจากน้อยไปมากและไม่ซ้ำ',
        );
      }
      previousPage = page.pageNumber;
      if (!page.text.trim()) continue;

      const text = (tokenIds.length ? '\n\n' : '') + page.text;
      const ids = await this.tokenizer.encode(text);
      for (const id of ids) {
        tokenIds.push(id);
        tokenPages.push(page.pageNumber);
      }
    }

    const chunks: DocumentChunk[] = [];
    let start = 0;
    while (start < tokenIds.length) {
      const end = Math.min(start + chunkSize, tokenIds.length);
      const content = await this.tokenizer.decode(tokenIds.slice(start, end));
      const tokenCount = await this.tokenizer.countTokens(content);
      //   while (
      //     end > start &&
      //     (content.includes('\uFFFD') || tokenCount > chunkSize)
      //   ) {
      //     end--;
      //     content = await this.tokenizer.decode(tokenIds.slice(start, end));
      //     tokenCount = await this.tokenizer.countTokens(content);
      //   }
      //   if (end <= previousEnd && start < previousEnd) {
      //     start = previousEnd;
      //     continue;
      //   }

      if (content.trim()) {
        chunks.push({
          chunkIndex: chunks.length,
          content,
          pageStart: tokenPages[start],
          pageEnd: tokenPages[end - 1],
          tokenCount,
        });
      }
      if (end === tokenIds.length) break;

      start = end - overlapSize;
    }

    return chunks;
  }
}
