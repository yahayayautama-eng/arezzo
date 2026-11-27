import * as pdfjsLib from 'pdfjs-dist';

// Configure PDF.js worker using Vite-bundled worker URL for 100% offline execution
pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
  'pdfjs-dist/build/pdf.worker.min.mjs',
  import.meta.url
).toString();

export interface RenderedPdfPage {
  pageNumber: number;
  totalPages: number;
  width: number;
  height: number;
  pngBytes: Uint8Array;
  dataUrl: string;
}

/**
 * Renders a PDF sheet music page to a crisp PNG buffer offline for OMR scanning.
 */
export async function renderPdfPageToPng(
  pdfBytes: ArrayBuffer,
  pageNumber = 1,
  scale = 2.0
): Promise<RenderedPdfPage> {
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(pdfBytes) });
  const pdf = await loadingTask.promise;
  const clampedPage = Math.max(1, Math.min(pdf.numPages, pageNumber));
  const page = await pdf.getPage(clampedPage);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(viewport.width);
  canvas.height = Math.floor(viewport.height);
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Unable to acquire 2D canvas context for PDF rendering.');

  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport, canvas }).promise;

  const dataUrl = canvas.toDataURL('image/png');
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
  if (!blob) throw new Error('Failed to encode PDF page to PNG.');
  const buf = await blob.arrayBuffer();

  return {
    pageNumber: clampedPage,
    totalPages: pdf.numPages,
    width: canvas.width,
    height: canvas.height,
    pngBytes: new Uint8Array(buf),
    dataUrl,
  };
}
