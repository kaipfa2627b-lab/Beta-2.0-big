import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import {
  type BookTextPage,
  getBookPageImage,
  getBookPdfBinary,
  getBookTextIndex,
  saveBookPageImage,
  saveBookTextIndex,
} from './storage';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

/**
 * Renders a single page of an already-loaded PDFDocumentProxy into a crisp WebP/JPEG Blob.
 */
async function renderPdfPageToBlob(
  pdfDoc: pdfjsLib.PDFDocumentProxy,
  pageNumber: number,
  scale = 1.75
): Promise<{ blob: Blob; thumbDataUrl?: string }> {
  const page = await pdfDoc.getPage(pageNumber);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D Kontext konnte nicht erstellt werden.');
  }

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({
    canvasContext: ctx,
    viewport,
    canvas,
  }).promise;

  let thumbDataUrl: string | undefined;
  if (pageNumber === 1) {
    const thumbCanvas = document.createElement('canvas');
    const thumbScale = 280 / viewport.width;
    thumbCanvas.width = 280;
    thumbCanvas.height = Math.floor(viewport.height * thumbScale);
    const tCtx = thumbCanvas.getContext('2d');
    if (tCtx) {
      tCtx.drawImage(canvas, 0, 0, thumbCanvas.width, thumbCanvas.height);
      thumbDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.8);
    }
    thumbCanvas.width = 0;
    thumbCanvas.height = 0;
  }

  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (result) => {
        if (result) resolve(result);
        else reject(new Error('Bild-Konvertierung fehlgeschlagen.'));
      },
      'image/webp',
      0.88
    );
  });

  // Clean up canvas memory immediately
  canvas.width = 0;
  canvas.height = 0;

  return { blob, thumbDataUrl };
}

export interface PdfIngestResult {
  pageCount: number;
  renderedInitial: number;
  coverDataUrl?: string;
}

/**
 * Loads a PDF ArrayBuffer, gets total page count, and renders initial pages immediately
 * so even large textbooks open right away as a finished Fachbuch.
 */
export async function ingestPdfAndRenderPages(
  bookId: string,
  arrayBuffer: ArrayBuffer,
  onProgress?: (rendered: number, total: number) => void
): Promise<PdfIngestResult> {
  // Clone buffer so pdfjs doesn't detach the original buffer stored in IndexedDB
  const bufferCopy = arrayBuffer.slice(0);
  const loadingTask = pdfjsLib.getDocument({ data: bufferCopy });
  const pdfDoc = await loadingTask.promise;
  const pageCount = pdfDoc.numPages;
  const initialLimit = Math.min(pageCount, 12);

  let coverDataUrl: string | undefined;

  for (let p = 1; p <= initialLimit; p++) {
    const { blob, thumbDataUrl } = await renderPdfPageToBlob(pdfDoc, p, 1.75);
    if (p === 1 && thumbDataUrl) {
      coverDataUrl = thumbDataUrl;
    }
    await saveBookPageImage(bookId, p, blob);
    onProgress?.(p, initialLimit);
  }

  await pdfDoc.cleanup();
  await loadingTask.destroy();
  return { pageCount, renderedInitial: initialLimit, coverDataUrl };
}

/**
 * Continues rendering remaining PDF pages in the background after the book is already open.
 */
export async function renderRemainingPdfPagesInBackground(
  bookId: string,
  startPage: number,
  pageCount: number,
  onPageRendered?: (renderedCount: number) => void
): Promise<void> {
  if (startPage > pageCount) return;
  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return;

  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  try {
    for (let p = startPage; p <= pageCount; p++) {
      const existing = await getBookPageImage(bookId, p);
      if (!existing) {
        const { blob } = await renderPdfPageToBlob(pdfDoc, p, 1.75);
        await saveBookPageImage(bookId, p, blob);
      }
      onPageRendered?.(p);
    }
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }
}

/**
 * Ensures a specific page image Blob exists in IndexedDB.
 * If somehow missing (e.g. interrupted earlier), renders it on demand from the saved PDF binary.
 */
export async function loadOrRenderPageImage(
  bookId: string,
  pageNumber: number
): Promise<Blob | null> {
  const existing = await getBookPageImage(bookId, pageNumber);
  if (existing) return existing;

  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return null;

  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  if (pageNumber < 1 || pageNumber > pdfDoc.numPages) {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
    return null;
  }

  const { blob } = await renderPdfPageToBlob(pdfDoc, pageNumber, 1.75);
  await saveBookPageImage(bookId, pageNumber, blob);
  await pdfDoc.cleanup();
  await loadingTask.destroy();
  return blob;
}

/**
 * Extracts and caches searchable plain text for every page of a saved PDF Fachbuch.
 */
export async function extractPdfTextIndex(
  bookId: string,
  onProgress?: (done: number, total: number) => void
): Promise<BookTextPage[]> {
  const cached = await getBookTextIndex(bookId);
  if (cached && cached.length > 0) {
    return cached;
  }

  const pdfBuffer = await getBookPdfBinary(bookId);
  if (!pdfBuffer) return [];

  const loadingTask = pdfjsLib.getDocument({ data: pdfBuffer.slice(0) });
  const pdfDoc = await loadingTask.promise;
  const pages: BookTextPage[] = [];

  try {
    for (let p = 1; p <= pdfDoc.numPages; p++) {
      const page = await pdfDoc.getPage(p);
      const tc = await page.getTextContent();
      const text = tc.items
        .map((item) => ('str' in item ? String(item.str) : ''))
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim();
      pages.push({ page: p, text });
      if (p === 1 || p % 5 === 0 || p === pdfDoc.numPages) {
        onProgress?.(p, pdfDoc.numPages);
      }
    }
    await saveBookTextIndex(bookId, pages);
  } finally {
    await pdfDoc.cleanup();
    await loadingTask.destroy();
  }

  return pages;
}
