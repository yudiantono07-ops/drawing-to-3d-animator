import type { PdfPagePayload } from './pdfAdapter';
import type { HarnessBreakdownDoc } from './breakdownTypes';
import type { HarnessSpec } from './harnessTypes';

export class HarnessBreakdownError extends Error {
  retryable: boolean;
  code: string;
  status?: number;

  constructor(
    message: string,
    options?: { retryable?: boolean; code?: string; status?: number },
  ) {
    super(message);
    this.name = 'HarnessBreakdownError';
    this.retryable = options?.retryable ?? true;
    this.code = options?.code ?? 'VISION_EXTRACTION_FAILED';
    this.status = options?.status;
  }
}

function isValidPngOrJpegDataUrl(url: string | undefined): boolean {
  if (!url || typeof url !== 'string') return false;
  const match = url.trim().match(/^data:(image\/(?:png|jpeg|jpg));base64,(.+)$/i);
  if (!match) return false;
  return match[2].trim().length >= 256;
}

/**
 * Call `/api/harness-breakdown` with bounded high-resolution rendered pages (<=2048px),
 * overlapping non-blank quadrant crops (`tiles`), and native PDF text layer.
 * Runs 4-pass bilingual (EN + JA/Kanji) Gemini Vision extraction on the server.
 *
 * IMPORTANT: Never invents fake placeholder rows (`CN-01..CN-04`).
 * On failure, throws `HarnessBreakdownError` so the UI displays an honest Error & Retry panel.
 */
export async function runHarnessBreakdownPipeline(params: {
  docId: string;
  fileName: string;
  format: string;
  pageCount: number;
  pages: PdfPagePayload[];
  pdfBase64?: string;
  forceBypassBlankCheck?: boolean;
  signal?: AbortSignal;
}): Promise<HarnessBreakdownDoc> {
  const validPages = params.pages
    .map((p) => {
      const allowBlank = Boolean(params.forceBypassBlankCheck || p.hasContentStream);
      const hasValidImage = (allowBlank || !p.isBlank) && isValidPngOrJpegDataUrl(p.dataUrl);
      const hasText = Boolean(p.text && p.text.trim().length > 0);
      if (!hasValidImage && !hasText) return null;

      const cleanTiles = p.tiles
        ? {
            titleBlock: isValidPngOrJpegDataUrl(p.tiles.titleBlock) ? p.tiles.titleBlock : undefined,
            topLeft: isValidPngOrJpegDataUrl(p.tiles.topLeft) ? p.tiles.topLeft : undefined,
            topRight: isValidPngOrJpegDataUrl(p.tiles.topRight) ? p.tiles.topRight : undefined,
            bottomLeft: isValidPngOrJpegDataUrl(p.tiles.bottomLeft) ? p.tiles.bottomLeft : undefined,
            bottomRight: isValidPngOrJpegDataUrl(p.tiles.bottomRight) ? p.tiles.bottomRight : undefined,
          }
        : undefined;

      return {
        pageNumber: p.pageNumber,
        dataUrl: hasValidImage ? p.dataUrl : '',
        text: p.text,
        tiles: cleanTiles,
      };
    })
    .filter((p): p is NonNullable<typeof p> => p !== null);

  if (validPages.length === 0 && !params.pdfBase64) {
    throw new HarnessBreakdownError(
      'Halaman PDF atau gambar tampak kosong/putih (tidak ada tinta atau teks). Gunakan "Paksa Proses (Bypass Cek Kosong)" jika file tetap berisi gambar.',
      { retryable: true, code: 'EMPTY_OR_INVALID_IMAGE', status: 400 },
    );
  }

  let res: Response;
  try {
    res = await fetch('/api/harness-breakdown', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal: params.signal,
      body: JSON.stringify({
        doc_id: params.docId,
        source_file_name: params.fileName,
        format: params.format,
        page_count: params.pageCount,
        pages: validPages,
        pdf_base64: params.pdfBase64,
      }),
    });
  } catch (err) {
    if (params.signal?.aborted) {
      throw new HarnessBreakdownError('Proses ekstraksi dibatalkan.', {
        retryable: true,
        code: 'ABORTED',
      });
    }
    throw new HarnessBreakdownError(
      err instanceof Error
        ? `Gagal terhubung ke server ekstraksi AI: ${err.message}`
        : 'Koneksi ke server ekstraksi AI gagal.',
      { retryable: true, code: 'NETWORK_ERROR' },
    );
  }

  let json: Record<string, unknown> = {};
  try {
    json = (await res.json()) as Record<string, unknown>;
  } catch {
    throw new HarnessBreakdownError(
      `Server mengembalikan respons tidak valid (HTTP ${res.status}).`,
      { retryable: true, code: 'INVALID_RESPONSE', status: res.status },
    );
  }

  if (!res.ok) {
    throw new HarnessBreakdownError(
      typeof json.message === 'string' && json.message.trim()
        ? json.message
        : `Ekstraksi AI gagal (HTTP ${res.status}).`,
      {
        retryable: json.retryable !== false,
        code: typeof json.error === 'string' ? json.error : `HTTP_${res.status}`,
        status: res.status,
      },
    );
  }

  if (!json.summary || !json.topology) {
    throw new HarnessBreakdownError(
      typeof json.message === 'string' && json.message.trim()
        ? json.message
        : 'Hasil ekstraksi Vision tidak memuat struktur dokumen yang lengkap.',
      { retryable: true, code: 'EMPTY_EXTRACTION' },
    );
  }

  const rawDoc = json as Partial<HarnessBreakdownDoc>;
  return {
    summary: rawDoc.summary!,
    wires: Array.isArray(rawDoc.wires) ? rawDoc.wires : [],
    connectors: Array.isArray(rawDoc.connectors) ? rawDoc.connectors : [],
    materials: Array.isArray(rawDoc.materials) ? rawDoc.materials : [],
    other_codes: Array.isArray(rawDoc.other_codes) ? rawDoc.other_codes : [],
    topology: {
      units: 'mm',
      trunk_segments: Array.isArray(rawDoc.topology?.trunk_segments)
        ? rawDoc.topology!.trunk_segments
        : [],
      branches: Array.isArray(rawDoc.topology?.branches) ? rawDoc.topology!.branches : [],
      taping_markers: Array.isArray(rawDoc.topology?.taping_markers)
        ? rawDoc.topology!.taping_markers
        : [],
      connectors_pos: Array.isArray(rawDoc.topology?.connectors_pos)
        ? rawDoc.topology!.connectors_pos
        : [],
    },
  };
}

/**
 * Deterministic converter from `HarnessBreakdownDoc.topology` (Single Source of Truth)
 * into the `HarnessSpec` consumed by `buildHarness3DModel`.
 */
export function breakdownToHarnessSpec(doc: HarnessBreakdownDoc): HarnessSpec {
  const markersByTarget = new Map<string, number[]>();
  doc.topology.taping_markers.forEach((tm) => {
    const list = markersByTarget.get(tm.target_id) || [];
    list.push(tm.offset_mm);
    markersByTarget.set(tm.target_id, list);
  });

  return {
    title: `${doc.summary.drawing_no} (${doc.summary.rev_no})`,
    sourceFile: doc.summary.source_file_name,
    extractionMode:
      doc.summary.extraction_mode === 'external_api' ||
      doc.summary.extraction_mode === 'gemini_vision'
        ? 'external_api'
        : 'heuristic_fallback',
    message: doc.summary.extraction_warning || doc.summary.notes[0],
    trunkSegments: doc.topology.trunk_segments.map((t) => ({
      id: t.id,
      label: t.label,
      lengthMm: t.length_mm,
      colorHint: t.color_hint,
      bundleRadius: t.bundle_radius,
    })),
    branches: doc.topology.branches.map((b) => ({
      id: b.id,
      fromNodeId: b.from_node_id,
      toNodeId: b.to_node_id,
      lengthMm: b.length_mm,
      angleDeg: b.angle_deg,
      connectorCode: b.connector_code,
      tapingMarkersMm: markersByTarget.get(b.id) || [],
      colorHint: b.color_hint,
      bundleRadius: b.bundle_radius,
    })),
    connectors: doc.topology.connectors_pos.map((cp) => ({
      code: cp.code,
      label: cp.label,
      side: cp.side,
    })),
  };
}
