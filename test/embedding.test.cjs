const assert = require('node:assert/strict');
const { test } = require('node:test');
const { EmbeddingService } = require('../dist/src/embedding/embedding.service');

test('returns 1024 finite values and requests document embeddings', async (t) => {
  t.mock.method(global, 'fetch', async (_, options) => {
    const body = JSON.parse(options.body);
    assert.equal(body.dimensions, 1024);
    assert.equal(body.task, 'retrieval.passage');
    assert.deepEqual(body.input, ['manual']);
    assert.equal(options.headers.Authorization, 'Bearer test-key');
    return {
      ok: true,
      json: async () => ({ data: [{ embedding: Array(1024).fill(0.5) }] }),
    };
  });
  const service = new EmbeddingService({ getOrThrow: () => 'test-key' });
  assert.equal((await service.jinaEmbedding(' manual ')).length, 1024);
});

test('rejects malformed responses, incorrect dimensions, and invalid numbers', async (t) => {
  let body;
  t.mock.method(global, 'fetch', async () => ({
    ok: true,
    json: async () => body,
  }));
  const service = new EmbeddingService({ getOrThrow: () => 'test-key' });
  const badValues = [
    Array(1023).fill(0),
    Array(1025).fill(0),
    Array(1024).fill(NaN),
    Array(1024).fill(Infinity),
    Array(1024).fill('0'),
  ];
  for (const embedding of badValues) {
    body = { data: [{ embedding }] };
    await assert.rejects(() => service.jinaEmbedding('manual'), /1024/);
  }
  for (body of [null, {}, { data: [] }, { data: null }, { data: [null] }]) {
    await assert.rejects(() => service.jinaEmbedding('manual'), /1024/);
  }
});

test('propagates Jina HTTP failures instead of returning an embedding', async (t) => {
  t.mock.method(global, 'fetch', async () => ({
    ok: false,
    status: 429,
    text: async () => 'rate limited',
  }));
  const service = new EmbeddingService({ getOrThrow: () => 'test-key' });
  await assert.rejects(
    () => service.jinaEmbedding('manual'),
    /Jina API 429: rate limited/,
  );
});
