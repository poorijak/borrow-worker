const assert = require('node:assert/strict');
const { test } = require('node:test');
const { ChunkingService } = require('../dist/src/chunking/chunking.service');
const { TokenizerService } = require('../dist/src/tokenizer/tokenizer.service');

const service = new ChunkingService({
  encode: async (text) =>
    Array.from(text, (character) => character.codePointAt(0)),
  decode: async (ids) => ids.map((id) => String.fromCodePoint(id)).join(''),
  countTokens: async (text) => Array.from(text).length,
});

test(
  'Jina v4 counts and chunks Thai/English text with real tokenizer',
  {
    skip: process.env.TEST_JINA_TOKENIZER !== '1',
  },
  async () => {
    const tokenizer = new TokenizerService();
    const chunker = new ChunkingService(tokenizer);
    const text =
      'คู่มือการใช้งานกล้อง Camera manual 🎥 ทดสอบภาษาไทยและ English. '.repeat(
        15,
      );
    assert.equal(await tokenizer.decode(await tokenizer.encode(text)), text);
    const chunks = await chunker.chunkPages([{ pageNumber: 21, text }], 32, 8);
    assert(chunks.length > 1);
    for (const chunk of chunks) {
      assert.equal(
        chunk.tokenCount,
        await tokenizer.countTokens(chunk.content),
      );
      assert(chunk.tokenCount <= 32);
      assert(!chunk.content.includes('\uFFFD'));
      assert.equal(chunk.pageStart, 21);
      assert.equal(chunk.pageEnd, 21);
    }
    const noOverlap = await chunker.chunkPages(
      [{ pageNumber: 21, text }],
      32,
      0,
    );
    assert.equal(noOverlap.map((chunk) => chunk.content).join(''), text);
  },
);

test('splits by token limit with overlap and sequential chunk indexes', async () => {
  const chunks = await service.chunkPages(
    [{ pageNumber: 1, text: 'abcdefghijklmnop' }],
    6,
    2,
  );
  assert.deepEqual(
    chunks.map((chunk) => chunk.content),
    ['abcdef', 'efghij', 'ijklmn', 'mnop'],
  );
  assert.deepEqual(
    chunks.map((chunk) => chunk.chunkIndex),
    [0, 1, 2, 3],
  );
  for (const chunk of chunks) {
    assert.equal(chunk.tokenCount, Array.from(chunk.content).length);
    assert(chunk.tokenCount <= 6);
  }
});

test('tracks source pages across boundaries and skips blank pages', async () => {
  const chunks = await service.chunkPages(
    [
      { pageNumber: 21, text: 'abcd' },
      { pageNumber: 22, text: '   ' },
      { pageNumber: 23, text: 'efgh' },
    ],
    8,
    2,
  );
  assert.deepEqual(
    chunks.map(({ content, pageStart, pageEnd }) => ({
      content,
      pageStart,
      pageEnd,
    })),
    [
      { content: 'abcd\n\nef', pageStart: 21, pageEnd: 23 },
      { content: 'efgh', pageStart: 23, pageEnd: 23 },
    ],
  );
});

test('zero overlap covers all original text without duplication', async () => {
  const chunks = await service.chunkPages(
    [{ pageNumber: 1, text: 'abcdefghijklmnop' }],
    5,
    0,
  );
  assert.equal(
    chunks.map((chunk) => chunk.content).join(''),
    'abcdefghijklmnop',
  );
});

test('empty and whitespace-only input produce no chunks', async () => {
  assert.deepEqual(await service.chunkPages([]), []);
  assert.deepEqual(
    await service.chunkPages([{ pageNumber: 1, text: '\n  ' }]),
    [],
  );
});

test('preserves Unicode text with token slices', async () => {
  const text = 'กิ้👨‍👩‍👧‍👦สวัสดี🎥ทดสอบ';
  const chunks = await service.chunkPages([{ pageNumber: 1, text }], 8, 0);
  for (const chunk of chunks) {
    assert(!chunk.content.includes('\uFFFD'));
    assert(chunk.tokenCount <= 8);
  }
  assert.equal(chunks.map((chunk) => chunk.content).join(''), text);
});

test('rejects invalid sizes and page numbering', async () => {
  const pages = [{ pageNumber: 1, text: 'abc' }];
  for (const [size, overlap] of [
    [0, 0],
    [2.5, 0],
    [5, -1],
    [5, 5],
    [5, 1.5],
  ]) {
    await assert.rejects(() => service.chunkPages(pages, size, overlap));
  }
  await assert.rejects(() =>
    service.chunkPages([{ pageNumber: 0, text: 'abc' }]),
  );
  await assert.rejects(() => service.chunkPages([...pages, ...pages]));
});

test('adjusts token boundaries for split UTF-8 characters', async () => {
  const byteTokenizer = {
    encode: async (text) => [...Buffer.from(text)],
    decode: async (ids) => Buffer.from(ids).toString('utf8'),
    countTokens: async (text) => Buffer.byteLength(text),
  };
  const chunker = new ChunkingService(byteTokenizer);
  const chunks = await chunker.chunkPages(
    [{ pageNumber: 1, text: 'a🎥b📷c' }],
    5,
    3,
  );
  assert.deepEqual(
    chunks.map((chunk) => chunk.content),
    ['a🎥', 'b📷', 'c'],
  );
  assert(
    chunks.every(
      (chunk) => !chunk.content.includes('\uFFFD') && chunk.tokenCount <= 5,
    ),
  );
  await assert.rejects(() =>
    chunker.chunkPages([{ pageNumber: 1, text: '🎥' }], 1, 0),
  );
});

test('encodes each source page once, then decodes fixed token windows', async () => {
  const encoded = [];
  const decoded = [];
  const chunker = new ChunkingService({
    encode: async (text) => {
      encoded.push(text);
      return Array.from(text, (char) => char.codePointAt(0));
    },
    decode: async (ids) => {
      decoded.push(ids);
      return ids.map((id) => String.fromCodePoint(id)).join('');
    },
    countTokens: async (text) => Array.from(text).length,
  });
  await chunker.chunkPages(
    [
      { pageNumber: 1, text: 'abcdef' },
      { pageNumber: 2, text: 'ghij' },
    ],
    5,
    2,
  );
  assert.deepEqual(encoded, ['abcdef', '\n\nghij']);
  assert(decoded.some((ids) => ids.length === 5));
});
