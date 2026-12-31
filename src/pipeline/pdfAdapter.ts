import * as pdfjsLib from 'pdfjs-dist';

// Use guaranteed same-origin local worker + CMap (essential for Japanese/Kanji CAD PDFs)
pdfjsLib.GlobalWorkerOptions.workerSrc = '/pdfjs/pdf.worker.min.mjs';

const PDFJS_DOC_OPTIONS = {
  cMapUrl: '/pdfjs/cmaps/',
  cMapPacked: true,
  standardFontDataUrl: '/pdfjs/standard_fonts/',
  wasmUrl: '/pdfjs/wasm/',
  useSystemFonts: true,
  isEvalSupported: false,
} as const;

export interface PdfRenderResult {
  pageNumber: number;
  pageCount: number;
  width: number;
  height: number;
  dataUrl: string;
  isBlank: boolean;
  lowInk?: boolean;
  hasContentStream?: boolean;
}

export interface PdfPageTiles {
  titleBlock?: string;
  topLeft?: string;
  topRight?: string;
  bottomLeft?: string;
  bottomRight?: string;
}

export interface PdfPagePayload {
  pageNumber: number;
  dataUrl: string;
  text: string;
  width: number;
  height: number;
  isBlank?: boolean;
  lowInk?: boolean;
  hasContentStream?: boolean;
  tiles?: PdfPageTiles;
}

export interface PdfInspectionResult {
  pageCount: number;
  thumbnails: Array<{
    pageNumber: number;
    dataUrl: string;
    isBlank: boolean;
    lowInk?: boolean;
    hasContentStream?: boolean;
  }>;
  allPagesText: Array<{ pageNumber: number; text: string }>;
}

const DEFAULT_MAX_EDGE = 1800; // 1600–2048px sweet spot for EN/JP Kanji OCR without bloating payload
const HARD_MAX_EDGE = 2048;
const DEFAULT_JPEG_QUALITY = 0.85;
const MAX_DATAURL_CHARS = 2.8 * 1024 * 1024; // ~2.1 MB binary per image

export interface CanvasContentStats {
  nonWhiteRatio: number;
  luminanceRange: number;
  stdDev: number;
  isBlank: boolean;
  lowInk: boolean;
}

/**
 * Accurate full-resolution strided luminance & variation scanner.
 * Avoids downsampling thin 0.2mm CAD lines to 96x96 (which falsely turns lines white!).
 */
export function analyzeCanvasContent(canvas: HTMLCanvasElement): CanvasContentStats {
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  const w = canvas.width;
  const h = canvas.height;
  if (!ctx || w <= 0 || h <= 0) {
    return { nonWhiteRatio: 0, luminanceRange: 0, stdDev: 0, isBlank: true, lowInk: true };
  }

  let data: Uint8ClampedArray;
  try {
    data = ctx.getImageData(0, 0, w, h).data;
  } catch {
    // If canvas readback fails, assume NOT blank so we never falsely block a real PDF
    return { nonWhiteRatio: 0.01, luminanceRange: 100, stdDev: 20, isBlank: false, lowInk: false };
  }

  const totalPixels = w * h;
  // Cap sampled pixels (~250k) while preserving full-resolution thin line hits across the page
  const step = Math.max(1, Math.floor(Math.sqrt(totalPixels / 250_000)));
  let sampled = 0;
  let nonWhite = 0;
  let minLum = 255;
  let maxLum = 0;
  let sumLum = 0;
  let sumSq = 0;

  for (let y = 0; y < h; y += step) {
    const rowOffset = y * w * 4;
    for (let x = 0; x < w; x += step) {
      const idx = rowOffset + x * 4;
      const a = data[idx + 3];
      if (a < 10) {
        sampled++;
        sumLum += 255;
        sumSq += 255 * 255;
        if (255 > maxLum) maxLum = 255;
        if (255 < minLum) minLum = 255;
        continue;
      }
      const r = data[idx];
      const g = data[idx + 1];
      const b = data[idx + 2];
      const lum = 0.299 * r + 0.587 * g + 0.114 * b;
      sampled++;
      sumLum += lum;
      sumSq += lum * lum;
      if (lum < minLum) minLum = lum;
      if (lum > maxLum) maxLum = lum;
      // Treat any pixel noticeably off pure white (including light gray CAD hairlines) as ink
      if (r < 246 || g < 246 || b < 246) {
        nonWhite++;
      }
    }
  }

  if (sampled === 0) {
    return { nonWhiteRatio: 0, luminanceRange: 0, stdDev: 0, isBlank: true, lowInk: true };
  }

  const mean = sumLum / sampled;
  const variance = Math.max(0, sumSq / sampled - mean * mean);
  const stdDev = Math.sqrt(variance);
  const luminanceRange = maxLum - minLum;
  const nonWhiteRatio = nonWhite / sampled;

  // Extremely permissive blank detection: only truly blank when almost zero variation AND ink
  const isBlank = nonWhiteRatio < 0.00005 && luminanceRange < 12 && stdDev < 1.2;
  const lowInk = nonWhiteRatio < 0.0004 && stdDev < 4.0;

  return { nonWhiteRatio, luminanceRange, stdDev, isBlank, lowInk };
}

/**
 * Backward-compatible helper using the full-resolution luminance analyzer.
 */
export function isCanvasBlank(canvas: HTMLCanvasElement): boolean {
  return analyzeCanvasContent(canvas).isBlank;
}

/**
 * Inspect PDF.js operator list to detect real vector paths, text, or embedded raster XObjects
 * even if canvas pixels look very thin/faint.
 */
async function detectPageOperatorContent(page: pdfjsLib.PDFPageProxy): Promise<boolean> {
  try {
    const opList = await page.getOperatorList();
    return Boolean(opList?.fnArray && opList.fnArray.length > 6);
  } catch {
    return false;
  }
}

/**
 * Extract text layer preserving visual line breaks via `hasEOL` and Y-position jumps
 * so local regex/table fallback can inspect row-by-row drawing contents accurately.
 */
async function extractStructuredPageText(page: pdfjsLib.PDFPageProxy): Promise<string> {
  try {
    const textContent = await page.getTextContent();
    const lines: string[] = [];
    let currentLine = '';
    let lastY: number | null = null;

    for (const item of textContent.items) {
      if (!('str' in item)) continue;
      const str = String(item.str || '');
      const y = Array.isArray(item.transform) ? Number(item.transform[5]) : NaN;
      const yChanged =
        lastY !== null && Number.isFinite(y) && Math.abs(y - lastY) > 4;

      if (yChanged && currentLine.trim()) {
        lines.push(currentLine.replace(/[ \t]+/g, ' ').trim());
        currentLine = '';
      }

      if (str) {
        currentLine += currentLine && !currentLine.endsWith(' ') && !str.startsWith(' ') ? ` ${str}` : str;
      }

      if ('hasEOL' in item && item.hasEOL && currentLine.trim()) {
        lines.push(currentLine.replace(/[ \t]+/g, ' ').trim());
        currentLine = '';
        lastY = null;
      } else if (Number.isFinite(y)) {
        lastY = y;
      }
    }

    if (currentLine.trim()) {
      lines.push(currentLine.replace(/[ \t]+/g, ' ').trim());
    }

    return lines.join('\n').trim();
  } catch {
    return '';
  }
}

/**
 * Helper to open a PDF document using reliable local same-origin worker & CJK CMap resources.
 */
function openPdfLoadingTask(pdfBytes: ArrayBuffer) {
  const copy = pdfBytes.slice(0);
  return pdfjsLib.getDocument({
    data: new Uint8Array(copy),
    ...PDFJS_DOC_OPTIONS,
  });
}

/**
 * Encode canvas as JPEG within a safe base64 size budget (quality ~0.85, stepping down if needed).
 */
function encodeJpegWithBudget(
  canvas: HTMLCanvasElement,
  initialQuality = DEFAULT_JPEG_QUALITY,
  maxChars = MAX_DATAURL_CHARS,
): string {
  const qualities = [initialQuality, Math.max(0.7, initialQuality - 0.1), 0.62];
  let out = '';
  for (const q of qualities) {
    out = canvas.toDataURL('image/jpeg', q);
    if (out.length <= maxChars) return out;
  }
  return out;
}

/**
 * Extract sharp overlapping cropped tiles from a rendered canvas so small
 * English & Japanese (Kanji/Katakana) tables and title blocks remain legible to Vision OCR.
 * Uses permissive threshold so faint CAD wiring quadrants are preserved.
 */
function buildCanvasTiles(sourceCanvas: HTMLCanvasElement, jpegQuality = 0.78): PdfPageTiles {
  const sw = sourceCanvas.width;
  const sh = sourceCanvas.height;

  const crop = (
    rx: number,
    ry: number,
    rw: number,
    rh: number,
    maxEdge = 1100,
    quality = jpegQuality,
  ): string | undefined => {
    const sx = Math.max(0, Math.floor(sw * rx));
    const sy = Math.max(0, Math.floor(sh * ry));
    const cw = Math.max(1, Math.min(sw - sx, Math.ceil(sw * rw)));
    const ch = Math.max(1, Math.min(sh - sy, Math.ceil(sh * rh)));
    const scale = Math.min(1, maxEdge / Math.max(cw, ch));
    const tw = Math.max(1, Math.round(cw * scale));
    const th = Math.max(1, Math.round(ch * scale));

    const tile = document.createElement('canvas');
    tile.width = tw;
    tile.height = th;
    const tctx = tile.getContext('2d');
    if (!tctx) return undefined;
    tctx.fillStyle = '#FFFFFF';
    tctx.fillRect(0, 0, tw, th);
    tctx.drawImage(sourceCanvas, sx, sy, cw, ch, 0, 0, tw, th);
    const stats = analyzeCanvasContent(tile);
    if (stats.nonWhiteRatio < 0.00001 && stats.luminanceRange < 8) return undefined;
    return encodeJpegWithBudget(tile, quality, 1.1 * 1024 * 1024);
  };

  return {
    titleBlock: crop(0.42, 0.62, 0.58, 0.38, 1280, 0.8),
    topLeft: crop(0.0, 0.0, 0.56, 0.56, 1100, 0.78),
    topRight: crop(0.44, 0.0, 0.56, 0.56, 1100, 0.78),
    bottomLeft: crop(0.0, 0.44, 0.56, 0.56, 1100, 0.78),
    bottomRight: crop(0.44, 0.44, 0.56, 0.56, 1100, 0.78),
  };
}

/**
 * Resize/encode a standalone image data URL (PNG/JPG/WEBP -> bounded JPEG ~0.85)
 * and build overlapping magnified tiles for Vision OCR.
 */
export async function generateImageTiles(
  dataUrl: string,
  targetMaxEdge = DEFAULT_MAX_EDGE,
): Promise<{
  dataUrl: string;
  width: number;
  height: number;
  isBlank: boolean;
  lowInk: boolean;
  tiles: PdfPageTiles;
}> {
  const img = await new Promise<HTMLImageElement>((resolve, reject) => {
    const el = new Image();
    el.crossOrigin = 'anonymous';
    el.onload = () => resolve(el);
    el.onerror = () => reject(new Error('Gagal memuat gambar untuk pemindaian Vision OCR.'));
    el.src = dataUrl;
  });

  const desiredEdge = Math.max(640, Math.min(HARD_MAX_EDGE, targetMaxEdge));
  const natW = img.naturalWidth || img.width || 1;
  const natH = img.naturalHeight || img.height || 1;
  const longest = Math.max(natW, natH, 1);
  const scale = longest > desiredEdge ? desiredEdge / longest : Math.min(1.8, desiredEdge / longest);
  const w = Math.max(1, Math.round(natW * scale));
  const h = Math.max(1, Math.round(natH * scale));

  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return { dataUrl, width: w, height: h, isBlank: false, lowInk: false, tiles: {} };
  }
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, w, h);
  ctx.drawImage(img, 0, 0, w, h);

  const stats = analyzeCanvasContent(canvas);
  const encoded = encodeJpegWithBudget(canvas, DEFAULT_JPEG_QUALITY);
  const tiles = stats.isBlank ? {} : buildCanvasTiles(canvas, 0.82);
  return {
    dataUrl: encoded,
    width: w,
    height: h,
    isBlank: stats.isBlank,
    lowInk: stats.lowInk,
    tiles,
  };
}

/**
 * Downscale rendered pages to a compact single-image JPEG payload for a single
 * resilient retry when Pass A-D encounters 400 / 429 / 5xx errors.
 */
export async function downscalePagesForRetry(
  pages: PdfPagePayload[],
  maxEdge = 1024,
  jpegQuality = 0.78,
): Promise<PdfPagePayload[]> {
  const results: PdfPagePayload[] = [];
  for (const page of pages) {
    if (!page.dataUrl) {
      results.push({ ...page, tiles: {} });
      continue;
    }
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const el = new Image();
        el.onload = () => resolve(el);
        el.onerror = () => reject(new Error('Gagal memuat ulang gambar untuk retry.'));
        el.src = page.dataUrl;
      });
      const natW = img.naturalWidth || img.width || 1;
      const natH = img.naturalHeight || img.height || 1;
      const scale = Math.min(1, maxEdge / Math.max(natW, natH, 1));
      const w = Math.max(1, Math.round(natW * scale));
      const h = Math.max(1, Math.round(natH * scale));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        results.push({ ...page, tiles: {} });
        continue;
      }
      ctx.fillStyle = '#FFFFFF';
      ctx.fillRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);

      let retryTitleBlock: string | undefined;
      if (page.pageNumber === 1) {
        const sx = Math.floor(w * 0.42);
        const sy = Math.floor(h * 0.62);
        const cw = Math.max(1, w - sx);
        const ch = Math.max(1, h - sy);
        const tb = document.createElement('canvas');
        tb.width = cw;
        tb.height = ch;
        const tbCtx = tb.getContext('2d');
        if (tbCtx) {
          tbCtx.fillStyle = '#FFFFFF';
          tbCtx.fillRect(0, 0, cw, ch);
          tbCtx.drawImage(canvas, sx, sy, cw, ch, 0, 0, cw, ch);
          const tbStats = analyzeCanvasContent(tb);
          if (!tbStats.isBlank) {
            retryTitleBlock = tb.toDataURL('image/jpeg', jpegQuality);
          }
        }
      }

      const stats = analyzeCanvasContent(canvas);
      results.push({
        ...page,
        dataUrl: encodeJpegWithBudget(canvas, jpegQuality, 900 * 1024),
        width: w,
        height: h,
        isBlank: stats.isBlank && !page.hasContentStream,
        lowInk: stats.lowInk,
        tiles: retryTitleBlock ? { titleBlock: retryTitleBlock } : {},
      });
    } catch {
      results.push({ ...page, tiles: {} });
    }
  }
  return results;
}

/**
 * Inspect PDF document exact page count (`pdf.numPages`), extract native text & vector stream flag
 * per page, and sequentially await thumbnail rendering so blank detection is accurate.
 */
export async function inspectPdfDocument(
  pdfBytes: ArrayBuffer,
  maxThumbnails = 24,
): Promise<PdfInspectionResult> {
  const loadingTask = openPdfLoadingTask(pdfBytes);
  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages;
    const thumbnails: PdfInspectionResult['thumbnails'] = [];
    const allPagesText: Array<{ pageNumber: number; text: string }> = [];
    const thumbLimit = Math.min(pageCount, maxThumbnails);

    for (let i = 1; i <= pageCount; i++) {
      const page = await pdf.getPage(i);

      const text = await extractStructuredPageText(page);
      allPagesText.push({ pageNumber: i, text });

      const hasContentStream = await detectPageOperatorContent(page);

      if (i <= thumbLimit) {
        const baseVp = page.getViewport({ scale: 1 });
        const scale = Math.min(0.65, 220 / Math.max(baseVp.width, baseVp.height, 1));
        const vp = page.getViewport({ scale: Math.max(0.15, scale) });

        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(vp.width));
        canvas.height = Math.max(1, Math.round(vp.height));
        const ctx = canvas.getContext('2d', { willReadFrequently: true });
        if (ctx) {
          ctx.save();
          ctx.fillStyle = '#FFFFFF';
          ctx.fillRect(0, 0, canvas.width, canvas.height);
          ctx.restore();

          await page.render({
            canvasContext: ctx,
            viewport: vp,
            canvas,
            intent: 'display',
            annotationMode: pdfjsLib.AnnotationMode.ENABLE,
          }).promise;

          const stats = analyzeCanvasContent(canvas);
          const hasAnyContent = hasContentStream || text.length > 0;
          thumbnails.push({
            pageNumber: i,
            dataUrl: canvas.toDataURL('image/png'),
            // Never mark a page blank if PDF has vector/image operators or embedded text!
            isBlank: stats.isBlank && !hasAnyContent,
            lowInk: stats.lowInk,
            hasContentStream: hasAnyContent,
          });
        }
      }
      page.cleanup();
    }

    return { pageCount, thumbnails, allPagesText };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Render PDF pages bounded cleanly to 1600–2048px (default 1800px, JPEG ~0.85)
 * with operator-list verification and non-blank overlapping quadrant crops.
 */
export async function renderAllPdfPages(
  pdfBytes: ArrayBuffer,
  targetMaxEdge = DEFAULT_MAX_EDGE,
  maxPages = 8,
): Promise<{ pageCount: number; pages: PdfPagePayload[] }> {
  const loadingTask = openPdfLoadingTask(pdfBytes);
  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages;
    const renderLimit = Math.min(pageCount, maxPages);
    const pages: PdfPagePayload[] = [];
    const desiredEdge = Math.max(640, Math.min(HARD_MAX_EDGE, targetMaxEdge));

    for (let i = 1; i <= renderLimit; i++) {
      const page = await pdf.getPage(i);
      const text = await extractStructuredPageText(page);

      const hasContentStream = await detectPageOperatorContent(page);

      const baseVp = page.getViewport({ scale: 1 });
      const longestEdge = Math.max(baseVp.width, baseVp.height, 1);
      const scale = Math.min(3.5, Math.max(0.5, desiredEdge / longestEdge));
      const vp = page.getViewport({ scale });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(vp.width));
      canvas.height = Math.max(1, Math.round(vp.height));
      const ctx = canvas.getContext('2d', { willReadFrequently: true });
      if (ctx) {
        ctx.save();
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        await page.render({
          canvasContext: ctx,
          viewport: vp,
          canvas,
          intent: 'display',
          annotationMode: pdfjsLib.AnnotationMode.ENABLE,
        }).promise;

        const stats = analyzeCanvasContent(canvas);
        const hasAnyContent = hasContentStream || text.length > 0;
        const fullDataUrl = encodeJpegWithBudget(canvas, DEFAULT_JPEG_QUALITY);
        const tiles = stats.isBlank && !hasAnyContent ? {} : buildCanvasTiles(canvas, 0.82);

        pages.push({
          pageNumber: i,
          dataUrl: fullDataUrl,
          text,
          width: canvas.width,
          height: canvas.height,
          isBlank: stats.isBlank && !hasAnyContent,
          lowInk: stats.lowInk,
          hasContentStream: hasAnyContent,
          tiles,
        });
      }
      page.cleanup();
    }

    return { pageCount, pages };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Render a specific PDF page to a high-resolution PNG data URL
 * bounded cleanly so it feeds sharply into the 3D Relief Worker or preview.
 */
export async function renderPdfPageToPng(
  pdfBytes: ArrayBuffer,
  pageNumber = 1,
  targetMaxEdge = 1280,
): Promise<PdfRenderResult> {
  const loadingTask = openPdfLoadingTask(pdfBytes);
  const pdf = await loadingTask.promise;

  try {
    const pageCount = pdf.numPages;
    const clampedPage = Math.max(1, Math.min(pageCount, pageNumber));
    const page = await pdf.getPage(clampedPage);

    const hasContentStream = await detectPageOperatorContent(page);

    const baseViewport = page.getViewport({ scale: 1 });
    const longestEdge = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(3, Math.max(0.8, targetMaxEdge / longestEdge));
    const viewport = page.getViewport({ scale });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) {
      throw new Error('Gagal membuat konteks kanvas untuk merender halaman PDF.');
    }

    ctx.save();
    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.restore();

    await page.render({
      canvasContext: ctx,
      viewport,
      canvas,
      intent: 'display',
      annotationMode: pdfjsLib.AnnotationMode.ENABLE,
    }).promise;

    const stats = analyzeCanvasContent(canvas);
    page.cleanup();

    return {
      pageNumber: clampedPage,
      pageCount,
      width: canvas.width,
      height: canvas.height,
      dataUrl: canvas.toDataURL('image/png'),
      isBlank: stats.isBlank && !hasContentStream,
      lowInk: stats.lowInk,
      hasContentStream,
    };
  } finally {
    await loadingTask.destroy();
  }
}

/**
 * Safely encode an ArrayBuffer (PDF bytes) to base64 for server-side PDF fallback.
 */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    binary += String.fromCharCode(...slice);
  }
  return btoa(binary);
}
