import { Injectable } from '@nestjs/common';
import { getDocumentProxy } from 'unpdf';

export interface ExtractedPdf {
  pageNumber: number;
  text: string;
}

@Injectable()
export class PdfService {
  async getPageTotal(buffer: Buffer): Promise<number> {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));

    try {
      return pdf.numPages;
    } finally {
      await pdf.loadingTask.destroy();
    }
  }

  async extractText(
    buffer: Buffer,
    pageStart: number,
    pageEnd: number,
  ): Promise<ExtractedPdf[]> {
    const pdf = await getDocumentProxy(new Uint8Array(buffer));

    try {
      if (
        !Number.isInteger(pageStart) ||
        !Number.isInteger(pageEnd) ||
        pageStart < 1 ||
        pageEnd < pageStart ||
        pageEnd > pdf.numPages
      ) {
        throw new RangeError(`Invalid PDF page range: ${pageStart}-${pageEnd}`);
      }

      const pages: ExtractedPdf[] = [];
      for (let pageNumber = pageStart; pageNumber <= pageEnd; pageNumber++) {
        const page = await pdf.getPage(pageNumber);
        try {
          const content = await page.getTextContent();
          const text = content.items
            .map((item) =>
              'str' in item ? item.str + (item.hasEOL ? '\n' : '') : '',
            )
            .join('');
          pages.push({ pageNumber, text });
        } finally {
          page.cleanup();
        }
      }

      return pages;
    } finally {
      await pdf.loadingTask.destroy();
    }
  }
}
