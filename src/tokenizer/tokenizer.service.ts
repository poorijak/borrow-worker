import { Injectable } from '@nestjs/common';
import { Tokenizer } from '@huggingface/tokenizers';

const MODEL_URL =
  'https://huggingface.co/jinaai/jina-embeddings-v4/resolve/main';

@Injectable()
export class TokenizerService {
  private tokenizerPromise?: Promise<Tokenizer>;

  async encode(text: string): Promise<number[]> {
    const tokenizer = await this.getTokenizer();
    return tokenizer.encode(text, { add_special_tokens: false }).ids;
  }

  async decode(tokenIds: number[]): Promise<string> {
    const tokenizer = await this.getTokenizer();
    return tokenizer.decode(tokenIds, {
      skip_special_tokens: true,
      clean_up_tokenization_spaces: false,
    });
  }

  async countTokens(text: string): Promise<number> {
    return (await this.encode(text)).length;
  }

  private getTokenizer(): Promise<Tokenizer> {
    this.tokenizerPromise ??= this.loadTokenizer().catch((error: unknown) => {
      this.tokenizerPromise = undefined;
      throw error;
    });
    return this.tokenizerPromise;
  }

  private async loadTokenizer(): Promise<Tokenizer> {
    const [tokenizerJson, tokenizerConfig] = await Promise.all([
      this.loadJson('tokenizer.json'),
      this.loadJson('tokenizer_config.json'),
    ]);
    return new Tokenizer(tokenizerJson, tokenizerConfig);
  }

  private async loadJson(filename: string): Promise<object> {
    const response = await fetch(`${MODEL_URL}/${filename}`, {
      signal: AbortSignal.timeout(30_000),
    });
    if (!response.ok) {
      throw new Error(`Cannot load Jina ${filename}: HTTP ${response.status}`);
    }
    const data: unknown = await response.json();
    if (typeof data !== 'object' || data === null || Array.isArray(data)) {
      throw new Error(`Invalid Jina tokenizer config: ${filename}`);
    }
    return data;
  }
}
