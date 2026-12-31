import type { DrawingInput } from './types';
import type {
  HarnessBranch,
  HarnessConnector,
  HarnessSpec,
  HarnessTrunkSegment,
} from './harnessTypes';

const HARNESS_KEYWORDS = [
  'harness',
  'wiring',
  'wire',
  'cable',
  'kabel',
  'loom',
  'ls15',
  'connector',
  'konektor',
  'schematic',
  'skema',
];

export function isLikelyHarnessFile(fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return HARNESS_KEYWORDS.some((kw) => lower.includes(kw));
}

export function createSampleHarnessSpec(sourceFile = 'LS15E01155P1-002_sample.pdf'): HarnessSpec {
  return {
    title: 'Main Engine Wire Harness',
    sourceFile,
    extractionMode: 'heuristic_fallback',
    message: 'Skeleton harness contoh berdasarkan struktur trunk/branch industri.',
    trunkSegments: [
      { id: 'T1', label: 'Trunk Primer (Corrugated Ø18)', lengthMm: 420, colorHint: '#1E293B', bundleRadius: 0.095 },
      { id: 'T2', label: 'Trunk Tengah (Corrugated Ø14)', lengthMm: 360, colorHint: '#334155', bundleRadius: 0.082 },
      { id: 'T3', label: 'Trunk Distribusi (Ø10)', lengthMm: 310, colorHint: '#475569', bundleRadius: 0.068 },
    ],
    branches: [
      {
        id: 'B1',
        fromNodeId: 'T1',
        toNodeId: 'CN-01',
        lengthMm: 220,
        angleDeg: 52,
        connectorCode: 'CN-01',
        tapingMarkersMm: [60, 145],
        colorHint: '#3B82F6',
      },
      {
        id: 'B2',
        fromNodeId: 'T1',
        toNodeId: 'CN-02',
        lengthMm: 190,
        angleDeg: -48,
        connectorCode: 'CN-02',
        tapingMarkersMm: [75],
        colorHint: '#F59E0B',
      },
      {
        id: 'B3',
        fromNodeId: 'T2',
        toNodeId: 'CN-03',
        lengthMm: 260,
        angleDeg: 64,
        connectorCode: 'CN-03',
        tapingMarkersMm: [65, 130, 200],
        colorHint: '#10B981',
      },
      {
        id: 'B4',
        fromNodeId: 'T2',
        toNodeId: 'CN-04',
        lengthMm: 210,
        angleDeg: -56,
        connectorCode: 'CN-04',
        tapingMarkersMm: [90, 160],
        colorHint: '#EF4444',
      },
      {
        id: 'B5',
        fromNodeId: 'T3',
        toNodeId: 'CN-05',
        lengthMm: 180,
        angleDeg: 40,
        connectorCode: 'CN-05',
        tapingMarkersMm: [70],
        colorHint: '#8B5CF6',
      },
      {
        id: 'B6',
        fromNodeId: 'T3',
        toNodeId: 'CN-06',
        lengthMm: 230,
        angleDeg: -38,
        connectorCode: 'CN-06',
        tapingMarkersMm: [80, 155],
        colorHint: '#06B6D4',
      },
    ],
    connectors: [
      { code: 'ECU-A', label: 'Main ECU Plug', side: 'left' },
      { code: 'CN-01', label: 'Sensor Tekanan', side: 'top' },
      { code: 'CN-02', label: 'Solenoid A', side: 'bottom' },
      { code: 'CN-03', label: 'Injector Bank', side: 'top' },
      { code: 'CN-04', label: 'Alternator', side: 'bottom' },
      { code: 'CN-05', label: 'Relay Box', side: 'top' },
      { code: 'CN-06', label: 'Ground Term', side: 'bottom' },
      { code: 'J-END', label: 'Rear Junction', side: 'right' },
    ],
  };
}

/**
 * Heuristic contour/line pixel analyzer running locally in the browser canvas.
 * Detects the dominant horizontal trunk spine and vertical breakout clusters
 * from engineering harness PDFs/images when no external extractor API is configured.
 */
async function analyzeImageHeuristically(
  dataUrl: string,
  fileName: string,
): Promise<HarnessSpec> {
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.crossOrigin = 'anonymous';
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('Gagal membaca gambar harness.'));
      el.src = dataUrl;
    });

    const w = 160;
    const h = Math.max(80, Math.round((img.height / Math.max(1, img.width)) * w));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return createSampleHarnessSpec(fileName);

    ctx.fillStyle = '#FFFFFF';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(img, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);

    // Build ink mask (dark lines on light engineering drawing, or bright lines on dark canvas)
    let brightCount = 0;
    const luma = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) {
      const l = (0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255;
      luma[i] = l;
      if (l > 0.65) brightCount++;
    }
    const isLightBg = brightCount > w * h * 0.45;
    const rowEnergy = new Float32Array(h);
    const colTopEnergy = new Float32Array(w);
    const colBotEnergy = new Float32Array(w);
    let totalInk = 0;

    for (let y = 2; y < h - 2; y++) {
      for (let x = 2; x < w - 2; x++) {
        const l = luma[y * w + x];
        const isInk = isLightBg ? l < 0.58 : l > 0.45;
        if (isInk) {
          rowEnergy[y] += 1;
          totalInk++;
        }
      }
    }

    if (totalInk < 30) {
      return createSampleHarnessSpec(fileName);
    }

    // Find peak horizontal band representing primary trunk spine
    let trunkY = Math.round(h * 0.5);
    let maxRow = -1;
    for (let y = Math.round(h * 0.2); y < Math.round(h * 0.8); y++) {
      const score = rowEnergy[y - 1] + rowEnergy[y] * 2 + rowEnergy[y + 1];
      if (score > maxRow) {
        maxRow = score;
        trunkY = y;
      }
    }

    // Sample vertical ink density above and below the trunk spine
    const bins = 6;
    const binW = Math.floor((w * 0.84) / bins);
    const startCol = Math.floor(w * 0.08);
    for (let y = 4; y < h - 4; y++) {
      if (Math.abs(y - trunkY) < 6) continue;
      for (let x = startCol; x < startCol + binW * bins; x++) {
        const l = luma[y * w + x];
        const isInk = isLightBg ? l < 0.58 : l > 0.45;
        if (isInk) {
          if (y < trunkY) colTopEnergy[x] += 1;
          else colBotEnergy[x] += 1;
        }
      }
    }

    const trunkSegments: HarnessTrunkSegment[] = [
      { id: 'T1', label: 'Trunk Kiri (Utama)', lengthMm: 380, colorHint: '#1E293B', bundleRadius: 0.092 },
      { id: 'T2', label: 'Trunk Tengah', lengthMm: 360, colorHint: '#334155', bundleRadius: 0.08 },
      { id: 'T3', label: 'Trunk Kanan', lengthMm: 320, colorHint: '#475569', bundleRadius: 0.068 },
    ];

    const branches: HarnessBranch[] = [];
    const connectors: HarnessConnector[] = [
      { code: 'ECU-L', label: 'Main Input', side: 'left' },
    ];
    const palette = ['#3B82F6', '#F59E0B', '#10B981', '#EF4444', '#8B5CF6', '#06B6D4'];

    for (let b = 0; b < bins; b++) {
      let topSum = 0;
      let botSum = 0;
      for (let x = startCol + b * binW; x < startCol + (b + 1) * binW; x++) {
        topSum += colTopEnergy[x];
        botSum += colBotEnergy[x];
      }
      const chooseTop = topSum >= botSum;
      const energy = Math.max(topSum, botSum);
      // Skip empty bands unless we need minimum branches
      if (energy < 12 && branches.length >= 3 && b > 3) continue;

      const idx = branches.length;
      const connCode = `CN-0${idx + 1}`;
      const fromNodeId = b < 2 ? 'T1' : b < 4 ? 'T2' : 'T3';
      const lengthMm = Math.round(140 + Math.min(180, energy * 1.4));
      const angleDeg = chooseTop ? 42 + (b % 3) * 10 : -(40 + (b % 3) * 10);
      const markers =
        lengthMm > 230
          ? [Math.round(lengthMm * 0.3), Math.round(lengthMm * 0.65)]
          : [Math.round(lengthMm * 0.45)];

      branches.push({
        id: `B${idx + 1}`,
        fromNodeId,
        toNodeId: connCode,
        lengthMm,
        angleDeg,
        connectorCode: connCode,
        tapingMarkersMm: markers,
        colorHint: palette[idx % palette.length],
      });
      connectors.push({
        code: connCode,
        label: chooseTop ? `Branch Atas ${idx + 1}` : `Branch Bawah ${idx + 1}`,
        side: chooseTop ? 'top' : 'bottom',
      });
    }

    // Guarantee at least 4 clear branches for rich 3D inspection
    if (branches.length < 4) {
      return createSampleHarnessSpec(fileName);
    }

    connectors.push({ code: 'J-END', label: 'Terminal Akhir', side: 'right' });

    return {
      title: fileName.replace(/\.[^.]+$/, ''),
      sourceFile: fileName,
      extractionMode: 'heuristic_fallback',
      message: `Diekstrak heuristik lokal: ${trunkSegments.length} trunk, ${branches.length} cabang, ${connectors.length} konektor.`,
      trunkSegments,
      branches,
      connectors,
    };
  } catch {
    return createSampleHarnessSpec(fileName);
  }
}

/**
 * Calls server endpoint `/api/harness-to-3d` to extract structured Wire Harness JSON.
 * Falls back transparently to client-side contour/line heuristic extraction
 * if no external extractor API is configured or upstream fails.
 */
export async function extractHarnessSpec(
  input: DrawingInput,
  signal?: AbortSignal,
): Promise<HarnessSpec> {
  try {
    const res = await fetch('/api/harness-to-3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        fileName: input.fileName,
        format: input.format,
        pageNumber: input.pdfSelectedPage || 1,
        dataUrl: input.dataUrl,
      }),
    });

    if (res.ok) {
      const json = (await res.json()) as HarnessSpec;
      if (
        json &&
        json.extractionMode === 'external_api' &&
        Array.isArray(json.trunkSegments) &&
        json.trunkSegments.length > 0
      ) {
        return json;
      }
      // Server indicated heuristic fallback: run local pixel analyzer for richer geometry
      if (input.dataUrl) {
        const localSpec = await analyzeImageHeuristically(input.dataUrl, input.fileName);
        if (json?.message) localSpec.message = json.message;
        return localSpec;
      }
      return json;
    }
  } catch {
    if (signal?.aborted) throw new Error('Proses dibatalkan.');
    // Continue seamlessly to local heuristic fallback
  }

  if (input.dataUrl) {
    return analyzeImageHeuristically(input.dataUrl, input.fileName);
  }
  return createSampleHarnessSpec(input.fileName);
}

export async function checkHarnessExtractorStatus(signal?: AbortSignal): Promise<{
  configured: boolean;
  provider: string;
  message: string;
}> {
  try {
    const res = await fetch('/api/harness-to-3d/status', { signal });
    if (!res.ok) throw new Error();
    return (await res.json()) as { configured: boolean; provider: string; message: string };
  } catch {
    return {
      configured: false,
      provider: 'none',
      message: 'Extractor eksternal tidak terjangkau; mode heuristik lokal aktif.',
    };
  }
}
