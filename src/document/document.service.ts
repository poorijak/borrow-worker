import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../prisma/prisma.service';
import { R2Service } from '../cloudflare/r2.service';
import { PdfService } from '../pdf/pdf.service';
import { ChunkingService, DocumentChunk } from '../chunking/chunking.service';
import { EmbeddingService } from '../embedding/embedding.service';
import { Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';

const PAGES_PER_BATCH = 20;

@Injectable()
export class DocumentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly r2: R2Service,
    private readonly pdf: PdfService,
    private readonly chunking: ChunkingService,
    private readonly embed: EmbeddingService,
  ) {}

  async processDocument(
    documentId: string,
    onProgress: (percent: number) => Promise<void>,
    jobId?: string,
  ) {
    const document = await this.prisma.documents.findUniqueOrThrow({
      where: { id: documentId },
    });
    try {
      await this.prisma.documents.update({
        where: { id: documentId },
        data: { status: 'PROCESSING' },
      });
      const content = await this.r2.download(document.storageKey);
      const pageCount = await this.pdf.getPageTotal(content);

      if (!Number.isInteger(pageCount) || pageCount < 1) {
        throw new Error(`Invalid PDF page count for document ${documentId}`);
      }

      const batches: {
        documentId: string;
        pageStart: number;
        pageEnd: number;
      }[] = [];

      for (
        let pageStart = 1;
        pageStart <= pageCount;
        pageStart += PAGES_PER_BATCH
      ) {
        batches.push({
          documentId: document.id,
          pageStart,
          pageEnd: Math.min(pageStart + PAGES_PER_BATCH - 1, pageCount),
        });
      }

      await this.prisma.$transaction([
        this.prisma.documents.update({
          where: { id: document.id },
          data: { pageCount },
        }),
        this.prisma.document_processing_batch.createMany({
          data: batches,
          skipDuplicates: true,
        }),
      ]);

      while (true) {
        const batch = await this.prisma.document_processing_batch.findFirst({
          where: {
            documentId,
            status: { not: 'COMPLETED' },
          },
          orderBy: { pageStart: 'asc' },
        });

        if (!batch) {
          break;
        }

        try {
          const claimed =
            await this.prisma.document_processing_batch.updateMany({
              where: { id: batch.id, status: { not: 'COMPLETED' } },
              data: {
                status: 'PROCESSING',
                errorCode: null,
                errorMessage: null,
                completedAt: null,
              },
            });
          if (!claimed.count) continue;
          const pages = await this.pdf.extractText(
            content,
            batch.pageStart,
            batch.pageEnd,
          );

          const chunks = await this.chunking.chunkPages(pages);

          const result: (DocumentChunk & { embedding: number[] })[] = [];

          for (const chunk of chunks) {
            const embedding = await this.embed.jinaEmbedding(
              chunk.content,
              {
                jobId,
                documentId,
                chunkIndex: chunk.chunkIndex,
                pageStart: chunk.pageStart,
                pageEnd: chunk.pageEnd,
              },
              document.embeddingModel,
            );

            result.push({
              ...chunk,
              embedding,
            });
          }

          await this.prisma.$transaction(
            async (tx) => {
              const rows = await tx.$queryRaw<{ status: string }[]>`
            SELECT "status"::text AS "status"
            FROM "document_processing_batch"
            WHERE "id" = ${batch.id}
            FOR UPDATE
          `;
              if (!rows.length)
                throw new Error(`Batch ${batch.id} no longer exists`);
              if (rows[0].status === 'COMPLETED') return;

              await tx.documents_chunk.deleteMany({
                where: {
                  documentId,
                  pageStart: { gte: batch.pageStart },
                  pageEnd: { lte: batch.pageEnd },
                },
              });

              if (result.length) {
                const values = result.map((chunk) => {
                  const vector = `[${chunk.embedding.join(',')}]`;
                  return Prisma.sql`(
                ${randomUUID()}, ${documentId}, ${chunk.chunkIndex},
                ${chunk.content}, ${chunk.content.trim()}, ${chunk.tokenCount},
                ${chunk.pageStart}, ${chunk.pageEnd}, ${vector}::vector(1024)
              )`;
                });
                await tx.$executeRaw(Prisma.sql`
              INSERT INTO "documents_chunk" (
                "id", "documentId", "chunkIndex", "content", "embeddingText",
                "tokenCount", "pageStart", "pageEnd", "embedding"
              ) VALUES ${Prisma.join(values)}
            `);
              }

              await tx.document_processing_batch.update({
                where: { id: batch.id },
                data: {
                  status: 'COMPLETED',
                  completedAt: new Date(),
                  errorCode: null,
                  errorMessage: null,
                  skippedPages: pages
                    .filter((page) => !page.text.trim())
                    .map((page) => page.pageNumber),
                },
              });

              const completed =
                await this.prisma.document_processing_batch.count({
                  where: { documentId, status: 'COMPLETED' },
                });

              await onProgress(Math.floor((completed / batches.length) * 100));
            },
            { timeout: 30_000 },
          );
        } catch (error) {
          await this.prisma.document_processing_batch.updateMany({
            where: { id: batch.id, status: { not: 'COMPLETED' } },
            data: {
              status: 'FAILED',
              errorCode: 'BATCH_PROCESSING_FAILED',
              errorMessage:
                error instanceof Error ? error.message : String(error),
            },
          });
          throw error;
        }
      }

      await this.prisma.documents.update({
        where: { id: documentId },
        data: { status: 'READY' },
      });
      return {
        documentId: document.id,
        pageCount,
        totalBatches: batches.length,
      };
    } catch (error) {
      await this.prisma.documents.updateMany({
        where: { id: documentId, status: { not: 'READY' } },
        data: { status: 'FAILED' },
      });
      throw error;
    }
  }
}
