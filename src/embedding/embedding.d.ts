export interface ProcessedChunk {
  chunk_index: number;
  content: string;
  heading: string;
  context: string;
  context_token_count: number;
  original_token_count: number;
  embedding_text: string;
  page_start: number;
  page_end: number;
  token_count: number;
  embedding: number[];
}

export interface ProcessDocumentResponse {
  context_model: string | null;
  model: string;
  dimensions: number;
  page_count: number;
  skipped_pages: number[];
  chunks: ProcessedChunk[];
}
