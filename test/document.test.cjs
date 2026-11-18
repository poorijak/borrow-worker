const assert = require('node:assert/strict');
const { test } = require('node:test');
const { DocumentService } = require('../dist/src/document/document.service');

function setup({ pageCount = 45, failInsert = false, blank = false } = {}) {
  const state = {
    document: {
      id: 'doc-1',
      storageKey: 'manual.pdf',
      embeddingModel: 'jina-embeddings-v4',
    },
    batches: [],
    chunks: [],
    extracted: [],
    embeddings: [],
    sql: [],
  };
  const updateBatch = ({ where, data }) => {
    const batch = state.batches.find((row) => row.id === where.id);
    if (!batch || (where.status && batch.status === where.status.not))
      return { count: 0 };
    Object.assign(batch, data);
    return { count: 1 };
  };
  const prisma = {
    documents: {
      findUniqueOrThrow: async () => ({ ...state.document }),
      update: async ({ data }) => Object.assign(state.document, data),
      updateMany: async ({ where, data }) => {
        if (!where.status || state.document.status !== where.status.not)
          Object.assign(state.document, data);
      },
    },
    document_processing_batch: {
      createMany: async ({ data, skipDuplicates }) => {
        assert.equal(skipDuplicates, true);
        for (const row of data) {
          if (
            !state.batches.some(
              (batch) =>
                batch.pageStart === row.pageStart &&
                batch.pageEnd === row.pageEnd,
            )
          ) {
            state.batches.push({
              ...row,
              id: `batch-${row.pageStart}`,
              status: 'PENDING',
            });
          }
        }
      },
      findFirst: async ({ orderBy }) => {
        assert.deepEqual(orderBy, { pageStart: 'asc' });
        return (
          state.batches
            .filter((batch) => batch.status !== 'COMPLETED')
            .sort((a, b) => a.pageStart - b.pageStart)[0] || null
        );
      },
      updateMany: async (args) => updateBatch(args),
    },
    $transaction: async (arg) => {
      if (Array.isArray(arg)) return Promise.all(arg);
      const snapshot = structuredClone({
        batches: state.batches,
        chunks: state.chunks,
      });
      try {
        return await arg({
          $queryRaw: async (strings, id) => {
            assert.match(strings.join('?'), /FOR UPDATE/);
            return state.batches
              .filter((batch) => batch.id === id)
              .map((batch) => ({ status: batch.status }));
          },
          documents_chunk: {
            deleteMany: async ({ where }) => {
              state.chunks = state.chunks.filter(
                (chunk) =>
                  !(
                    chunk.documentId === where.documentId &&
                    chunk.pageStart >= where.pageStart.gte &&
                    chunk.pageEnd <= where.pageEnd.lte
                  ),
              );
            },
          },
          $executeRaw: async (sql) => {
            state.sql.push(sql);
            if (failInsert) {
              failInsert = false;
              throw new Error('simulated insert failure');
            }
            for (let i = 0; i < sql.values.length; i += 9) {
              const [
                id,
                documentId,
                chunkIndex,
                content,
                embeddingText,
                tokenCount,
                pageStart,
                pageEnd,
                vector,
              ] = sql.values.slice(i, i + 9);
              state.chunks.push({
                id,
                documentId,
                chunkIndex,
                content,
                embeddingText,
                tokenCount,
                pageStart,
                pageEnd,
                vector,
              });
            }
          },
          document_processing_batch: {
            update: async (args) => updateBatch(args),
          },
        });
      } catch (error) {
        state.batches = snapshot.batches;
        state.chunks = snapshot.chunks;
        throw error;
      }
    },
  };
  const service = new DocumentService(
    prisma,
    {
      download: async (key) => {
        assert.equal(key, 'manual.pdf');
        return Buffer.from('pdf');
      },
    },
    {
      getPageTotal: async () => pageCount,
      extractText: async (_, start, end) => {
        state.extracted.push([start, end]);
        return [
          {
            pageNumber: start,
            text: blank ? '' : "manual'); DROP TABLE documents; --",
          },
        ];
      },
    },
    {
      chunkPages: async (pages) =>
        blank
          ? []
          : [
              {
                chunkIndex: 0,
                content: pages[0].text,
                pageStart: pages[0].pageNumber,
                pageEnd: pages[0].pageNumber,
                tokenCount: 10,
              },
            ],
    },
    {
      jinaEmbedding: async (text) => {
        state.embeddings.push(text);
        return Array(1024).fill(0.5);
      },
    },
  );
  return { service, state };
}

test('persists vectors and completes 20-page checkpoints before READY', async () => {
  const { service, state } = setup();
  assert.deepEqual(await service.processDocument('doc-1'), {
    documentId: 'doc-1',
    pageCount: 45,
    totalBatches: 3,
  });
  assert.deepEqual(state.extracted, [
    [1, 20],
    [21, 40],
    [41, 45],
  ]);
  assert.equal(state.document.status, 'READY');
  assert.equal(state.chunks.length, 3);
  assert(
    state.batches.every(
      (batch) =>
        batch.status === 'COMPLETED' && batch.completedAt instanceof Date,
    ),
  );
  for (const sql of state.sql) {
    assert(!sql.text.includes('DROP TABLE'));
    assert(
      sql.values.some(
        (value) => typeof value === 'string' && value.includes('DROP TABLE'),
      ),
    );
    assert.match(sql.text, /::vector\(1024\)/);
    assert.equal(JSON.parse(sql.values[8]).length, 1024);
  }
  await service.processDocument('doc-1');
  assert.equal(state.embeddings.length, 3);
  assert.equal(state.chunks.length, 3);
});

test('insert failure rolls back deletion and checkpoint; retry replaces only failed batch', async () => {
  const { service, state } = setup({ pageCount: 21, failInsert: true });
  state.chunks.push({
    id: 'existing',
    documentId: 'doc-1',
    pageStart: 1,
    pageEnd: 1,
  });
  await assert.rejects(
    () => service.processDocument('doc-1'),
    /simulated insert failure/,
  );
  assert.equal(state.document.status, 'FAILED');
  assert.equal(state.batches[0].status, 'FAILED');
  assert.equal(state.batches[0].errorCode, 'BATCH_PROCESSING_FAILED');
  assert.equal(state.chunks[0].id, 'existing');
  assert(!state.batches[0].completedAt);
  await service.processDocument('doc-1');
  assert.equal(state.document.status, 'READY');
  assert.equal(state.chunks.length, 2);
  assert(!state.chunks.some((row) => row.id === 'existing'));
  assert(
    state.batches.every(
      (batch) => batch.status === 'COMPLETED' && batch.errorMessage === null,
    ),
  );
});

test('retry skips completed batches and preserves their chunks', async () => {
  const { service, state } = setup();
  state.batches.push({
    id: 'batch-1',
    documentId: 'doc-1',
    pageStart: 1,
    pageEnd: 20,
    status: 'COMPLETED',
  });
  state.chunks.push({
    id: 'completed-chunk',
    documentId: 'doc-1',
    pageStart: 1,
    pageEnd: 20,
  });
  await service.processDocument('doc-1');
  assert.deepEqual(state.extracted, [
    [21, 40],
    [41, 45],
  ]);
  assert(state.chunks.some((chunk) => chunk.id === 'completed-chunk'));
  assert.equal(state.chunks.length, 3);
});

test('blank batch records skipped pages without invalid empty INSERT', async () => {
  const { service, state } = setup({ pageCount: 1, blank: true });
  await service.processDocument('doc-1');
  assert.equal(state.document.status, 'READY');
  assert.deepEqual(state.batches[0].skippedPages, [1]);
  assert.equal(state.batches[0].status, 'COMPLETED');
  assert.equal(state.sql.length, 0);
  assert.equal(state.embeddings.length, 0);
});
