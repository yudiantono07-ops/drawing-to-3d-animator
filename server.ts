import 'dotenv/config';
import crypto from 'crypto';
import express from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import {
  extractHarnessWithGeminiVision,
  getEnvAudit,
  resolveVisionModelConfig,
  runTextOnlySanityCheck,
} from './server/geminiHarnessExtractor.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

type AutoJobStatus =
  | 'queued'
  | 'parsing_pdf'
  | 'generating_3d'
  | 'rigging_motion'
  | 'ready'
  | 'error';

interface AutoJobRecord {
  jobId: string;
  fileName: string;
  format: string;
  status: AutoJobStatus;
  progress: number;
  stageLabel: string;
  mode: 'external_api' | 'local_fallback';
  message?: string;
  error?: string;
  glbBuffer?: Buffer;
  mp4Buffer?: Buffer;
  recommendedAnimation: {
    turntableEnabled: boolean;
    explodeEnabled: boolean;
    cameraOrbit: boolean;
    duration: number;
  };
  createdAt: number;
  updatedAt: number;
}

const ALLOWED_FORMATS = new Set(['png', 'jpg', 'webp', 'svg', 'dxf', 'pdf']);
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_JOBS = 40;
const JOB_TTL_MS = 30 * 60 * 1000;

const jobs = new Map<string, AutoJobRecord>();

function pruneJobs() {
  const now = Date.now();
  for (const [id, rec] of jobs) {
    if (now - rec.createdAt > JOB_TTL_MS) {
      jobs.delete(id);
    }
  }
  while (jobs.size > MAX_JOBS) {
    const oldestKey = jobs.keys().next().value;
    if (!oldestKey) break;
    jobs.delete(oldestKey);
  }
}

function sanitizeDownloadName(raw: string, ext: 'glb' | 'mp4'): string {
  const base = raw
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .slice(0, 60);
  return `${base || 'auto_3d_model'}.${ext}`;
}

function validateEnvProviderUrl(raw: string): URL | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toPublicSnapshot(rec: AutoJobRecord) {
  return {
    jobId: rec.jobId,
    status: rec.status,
    progress: rec.progress,
    stageLabel: rec.stageLabel,
    mode: rec.mode,
    message: rec.message,
    error: rec.error,
    glbUrl: rec.glbBuffer ? `/api/auto-animate/${rec.jobId}/asset/glb` : null,
    mp4Url: rec.mp4Buffer ? `/api/auto-animate/${rec.jobId}/asset/mp4` : null,
    recommendedAnimation: rec.recommendedAnimation,
    createdAt: rec.createdAt,
    updatedAt: rec.updatedAt,
  };
}

async function fetchExternalBinaryOrBase64(
  url: URL,
  apiKey: string,
  payload: Record<string, unknown>,
  binaryContentHint: string,
  base64Keys: string[],
): Promise<Buffer> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 50_000);
  try {
    const upstream = await fetch(url.toString(), {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      signal: controller.signal,
      body: JSON.stringify(payload),
    });

    if (!upstream.ok) {
      throw new Error(`Provider mengembalikan status ${upstream.status}.`);
    }

    const ct = (upstream.headers.get('content-type') || '').toLowerCase();
    if (ct.includes(binaryContentHint) || ct.includes('octet-stream')) {
      return Buffer.from(await upstream.arrayBuffer());
    }

    const json = (await upstream.json()) as Record<string, unknown>;
    for (const k of base64Keys) {
      const val = json[k];
      if (typeof val === 'string' && val.length > 0) {
        return Buffer.from(val, 'base64');
      }
    }
    throw new Error('Respons provider tidak memuat payload biner atau base64 yang valid.');
  } finally {
    clearTimeout(timeout);
  }
}

async function processAutoAnimateJob(
  rec: AutoJobRecord,
  payload: {
    fileName: string;
    format: string;
    mimeType: string;
    dataUrl?: string;
    textContent?: string;
    pageNumber?: number;
    options?: Record<string, unknown>;
  },
) {
  const update = (patch: Partial<AutoJobRecord>) => {
    Object.assign(rec, patch, { updatedAt: Date.now() });
  };

  try {
    const modelUrl = validateEnvProviderUrl(process.env.IMAGE_TO_3D_API_URL || '');
    const modelKey = (process.env.IMAGE_TO_3D_API_KEY || '').trim();
    const videoUrl = validateEnvProviderUrl(process.env.IMAGE_TO_VIDEO_API_URL || '');
    const videoKey = (process.env.IMAGE_TO_VIDEO_API_KEY || '').trim();
    const hasExternal = Boolean(modelUrl || videoUrl);

    if (rec.format === 'pdf') {
      update({
        status: 'parsing_pdf',
        progress: 22,
        stageLabel: `Menyiapkan halaman PDF #${payload.pageNumber || 1}`,
      });
      await sleep(240);
    }

    update({
      status: 'generating_3d',
      progress: hasExternal ? 48 : 52,
      stageLabel: modelUrl
        ? 'Menghasilkan model 3D melalui provider eksternal'
        : 'Menyiapkan pipeline 3D lokal (fallback)',
    });

    if (modelUrl) {
      try {
        rec.glbBuffer = await fetchExternalBinaryOrBase64(
          modelUrl,
          modelKey,
          payload,
          'model/gltf-binary',
          ['glbBase64', 'modelBase64'],
        );
        update({ mode: 'external_api' });
      } catch (err) {
        // Gracefully degrade to local fallback instead of failing the workflow
        update({
          mode: 'local_fallback',
          message:
            err instanceof Error
              ? `Provider Image-to-3D tidak tersedia (${err.message}). Beralih ke fallback lokal.`
              : 'Provider Image-to-3D gagal. Beralih ke fallback lokal.',
        });
      }
    } else {
      await sleep(260);
    }

    update({
      status: 'rigging_motion',
      progress: 82,
      stageLabel: videoUrl
        ? 'Merender animasi video melalui provider eksternal'
        : 'Menyiapkan animasi Turntable & Camera Orbit otomatis',
    });

    if (videoUrl) {
      try {
        rec.mp4Buffer = await fetchExternalBinaryOrBase64(
          videoUrl,
          videoKey,
          payload,
          'video/mp4',
          ['mp4Base64', 'videoBase64'],
        );
        update({ mode: 'external_api' });
      } catch (err) {
        const note =
          err instanceof Error
            ? `Provider Image-to-Video tidak tersedia (${err.message}). Menggunakan perekaman kanvas MP4/WebM lokal.`
            : 'Provider Image-to-Video gagal. Menggunakan perekaman kanvas lokal.';
        update({
          message: rec.message ? `${rec.message} ${note}` : note,
        });
      }
    } else {
      await sleep(240);
    }

    update({
      status: 'ready',
      progress: 100,
      stageLabel: rec.mode === 'external_api' ? 'Model & animasi siap diputar' : 'Siap diputar (mode lokal)',
      message:
        rec.message ||
        (rec.mode === 'external_api'
          ? 'Aset dari provider eksternal siap diunduh.'
          : 'API eksternal belum dikonfigurasi — menggunakan fallback relief/extrude lokal dengan animasi Turntable & Camera Orbit otomatis.'),
    });
  } catch (err) {
    update({
      status: 'error',
      progress: 100,
      stageLabel: 'Gagal memproses job',
      error: err instanceof Error ? err.message : 'Terjadi kesalahan saat memproses antrean.',
    });
  }
}

async function startServer() {
  const app = express();

  app.use(express.json({ limit: '45mb' }));

  // Explicitly catch body-parser errors (413 payload too large / truncated JSON from proxy)
  app.use((err: Error & { type?: string; status?: number }, _req: express.Request, res: express.Response, next: express.NextFunction) => {
    if (err && (err.type === 'entity.too.large' || err.status === 413)) {
      console.error('[BodyParser] Payload melebihi batas:', { status: 413, type: err.type });
      res.status(413).json({
        error: 'PAYLOAD_TOO_LARGE',
        status: 413,
        message: 'Ukuran gambar/tile melebihi batas payload server. Coba halaman lebih sedikit atau resolusi lebih rendah.',
        retryable: true,
      });
      return;
    }
    if (err && err.type === 'entity.parse.failed') {
      console.error('[BodyParser] JSON terpotong/rusak:', { status: 400, type: err.type });
      res.status(400).json({
        error: 'MALFORMED_JSON',
        status: 400,
        message: 'Payload permintaan terpotong atau tidak valid (400). Kemungkinan batas proxy tercapai.',
        retryable: true,
      });
      return;
    }
    next(err);
  });

  // Serve local same-origin PDF.js worker + CJK CMaps + standard fonts (reliable in dev & prod)
  const pdfjsDir = path.resolve(__dirname, 'node_modules/pdfjs-dist');
  const pdfjsDistDir = path.resolve(__dirname, 'dist/pdfjs');
  const pdfjsRoot = fs.existsSync(path.join(pdfjsDir, 'build/pdf.worker.min.mjs'))
    ? pdfjsDir
    : pdfjsDistDir;

  app.get('/pdfjs/pdf.worker.min.mjs', (_req, res) => {
    const candidateA = path.join(pdfjsDir, 'build/pdf.worker.min.mjs');
    const candidateB = path.join(pdfjsDistDir, 'pdf.worker.min.mjs');
    const filePath = fs.existsSync(candidateA) ? candidateA : candidateB;
    if (fs.existsSync(filePath)) {
      res.setHeader('Content-Type', 'text/javascript; charset=utf-8');
      res.sendFile(filePath);
    } else {
      res.status(404).send('PDF.js worker not found');
    }
  });
  for (const sub of ['cmaps', 'standard_fonts', 'wasm']) {
    const dirPath = path.join(pdfjsRoot, sub);
    if (fs.existsSync(dirPath)) {
      app.use(`/pdfjs/${sub}`, express.static(dirPath));
    }
  }

  // Pluggable Image-to-3D & Image-to-Video status endpoint (never returns secrets)
  app.get('/api/image-to-3d/status', (_req, res) => {
    const modelUrl = validateEnvProviderUrl(process.env.IMAGE_TO_3D_API_URL || '');
    const videoUrl = validateEnvProviderUrl(process.env.IMAGE_TO_VIDEO_API_URL || '');
    const provider = (process.env.IMAGE_TO_3D_PROVIDER || 'custom-glb').trim();
    const videoProvider = (process.env.IMAGE_TO_VIDEO_PROVIDER || 'custom-mp4').trim();

    res.json({
      configured: Boolean(modelUrl),
      provider: modelUrl ? provider : 'none',
      endpointConfigured: Boolean(modelUrl),
      videoConfigured: Boolean(videoUrl),
      videoProvider: videoUrl ? videoProvider : 'none',
      message: modelUrl
        ? `Adapter eksternal "${provider}" aktif melalui server proxy.`
        : 'API eksternal belum dikonfigurasi di server — One-Click Auto akan menggunakan fallback relief/extrude lokal tanpa error.',
    });
  });

  // Async One-Click Auto 3D Animation job submission
  app.post('/api/auto-animate', (req, res) => {
    pruneJobs();

    const body = (req.body ?? {}) as Record<string, unknown>;
    const format = typeof body.format === 'string' ? body.format.toLowerCase().trim() : '';
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 120)
        : 'drawing';
    const mimeType =
      typeof body.mimeType === 'string' ? body.mimeType.slice(0, 100) : 'application/octet-stream';
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : undefined;
    const textContent = typeof body.textContent === 'string' ? body.textContent : undefined;
    const pageNumber =
      typeof body.pageNumber === 'number' && Number.isFinite(body.pageNumber)
        ? Math.max(1, Math.min(500, Math.round(body.pageNumber)))
        : 1;
    const options =
      typeof body.options === 'object' && body.options && !Array.isArray(body.options)
        ? (body.options as Record<string, unknown>)
        : {};

    if (!ALLOWED_FORMATS.has(format)) {
      res.status(400).json({
        error: 'UNSUPPORTED_FORMAT',
        message: 'Format file tidak didukung. Gunakan PNG, JPG, WEBP, SVG, DXF, atau PDF.',
      });
      return;
    }

    if (!dataUrl && !textContent) {
      res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Payload gambar tidak lengkap (dataUrl atau textContent wajib ada).',
      });
      return;
    }

    const jobId = crypto.randomUUID();
    const now = Date.now();
    const isVector = format === 'svg' || format === 'dxf';

    const record: AutoJobRecord = {
      jobId,
      fileName,
      format,
      status: 'queued',
      progress: 8,
      stageLabel: 'Masuk antrean otomatis',
      mode: 'local_fallback',
      recommendedAnimation: {
        turntableEnabled: true,
        explodeEnabled: isVector,
        cameraOrbit: true,
        duration: 6,
      },
      createdAt: now,
      updatedAt: now,
    };

    jobs.set(jobId, record);

    // Execute job asynchronously so POST returns immediately
    setImmediate(() => {
      void processAutoAnimateJob(record, {
        fileName,
        format,
        mimeType,
        dataUrl,
        textContent,
        pageNumber,
        options,
      });
    });

    res.status(202).json(toPublicSnapshot(record));
  });

  // Poll job status
  app.get('/api/auto-animate/:jobId', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!UUID_RE.test(jobId)) {
      res.status(400).json({ error: 'INVALID_JOB_ID', message: 'ID job tidak valid.' });
      return;
    }
    const record = jobs.get(jobId);
    if (!record) {
      res.status(404).json({ error: 'JOB_NOT_FOUND', message: 'Job tidak ditemukan atau sudah kedaluwarsa.' });
      return;
    }
    res.json(toPublicSnapshot(record));
  });

  // Download generated GLB asset from job
  app.get('/api/auto-animate/:jobId/asset/glb', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!UUID_RE.test(jobId)) {
      res.status(400).json({ error: 'INVALID_JOB_ID', message: 'ID job tidak valid.' });
      return;
    }
    const record = jobs.get(jobId);
    if (!record || !record.glbBuffer) {
      res.status(404).json({ error: 'ASSET_NOT_FOUND', message: 'Aset GLB eksternal tidak tersedia.' });
      return;
    }
    const name = sanitizeDownloadName(record.fileName, 'glb');
    res.setHeader('Content-Type', 'model/gltf-binary');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(record.glbBuffer);
  });

  // Download generated MP4 asset from job
  app.get('/api/auto-animate/:jobId/asset/mp4', (req, res) => {
    const jobId = String(req.params.jobId || '');
    if (!UUID_RE.test(jobId)) {
      res.status(400).json({ error: 'INVALID_JOB_ID', message: 'ID job tidak valid.' });
      return;
    }
    const record = jobs.get(jobId);
    if (!record || !record.mp4Buffer) {
      res.status(404).json({ error: 'ASSET_NOT_FOUND', message: 'Video MP4 eksternal tidak tersedia.' });
      return;
    }
    const name = sanitizeDownloadName(record.fileName, 'mp4');
    res.setHeader('Content-Type', 'video/mp4');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.send(record.mp4Buffer);
  });

  // Legacy direct proxy route for manual Image-to-3D adapter selection
  app.post('/api/image-to-3d', async (req, res) => {
    const apiUrl = validateEnvProviderUrl(process.env.IMAGE_TO_3D_API_URL || '');
    const apiKey = (process.env.IMAGE_TO_3D_API_KEY || '').trim();

    if (!apiUrl) {
      res.status(501).json({
        error: 'PROVIDER_NOT_CONFIGURED',
        message:
          'Adapter Image-to-3D eksternal belum dikonfigurasi. Atur IMAGE_TO_3D_API_URL pada environment server.',
      });
      return;
    }

    const { fileName, format, mimeType, dataUrl, textContent, options } = req.body ?? {};
    const normFormat = typeof format === 'string' ? format.toLowerCase().trim() : '';
    if (!ALLOWED_FORMATS.has(normFormat) || (!dataUrl && !textContent)) {
      res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Payload gambar tidak lengkap atau format tidak didukung.',
      });
      return;
    }

    try {
      const glbBuffer = await fetchExternalBinaryOrBase64(
        apiUrl,
        apiKey,
        {
          fileName: String(fileName || 'drawing').slice(0, 120),
          format: normFormat,
          mimeType: String(mimeType || 'application/octet-stream').slice(0, 100),
          dataUrl: typeof dataUrl === 'string' ? dataUrl : undefined,
          textContent: typeof textContent === 'string' ? textContent : undefined,
          options: typeof options === 'object' && options ? options : {},
        },
        'model/gltf-binary',
        ['glbBase64', 'modelBase64'],
      );
      res.setHeader('Content-Type', 'model/gltf-binary');
      res.send(glbBuffer);
    } catch (err) {
      const message =
        err instanceof Error && err.name === 'AbortError'
          ? 'Permintaan ke provider Image-to-3D melewati batas waktu.'
          : err instanceof Error
            ? err.message
            : 'Gagal menghubungi provider Image-to-3D eksternal.';
      res.status(502).json({ error: 'PROXY_FAILED', message });
    }
  });

  // Wire Harness extractor status endpoint (never returns secrets)
  app.get('/api/harness-to-3d/status', (_req, res) => {
    const harnessUrl = validateEnvProviderUrl(process.env.HARNESS_EXTRACTOR_API_URL || '');
    const provider = (process.env.HARNESS_EXTRACTOR_PROVIDER || 'custom-harness').trim();
    res.json({
      configured: Boolean(harnessUrl),
      provider: harnessUrl ? provider : 'none',
      message: harnessUrl
        ? `Extractor harness eksternal "${provider}" aktif melalui server proxy.`
        : 'HARNESS_EXTRACTOR_API_URL belum diatur — menggunakan analisis heuristik kontur/garis lokal.',
    });
  });

  // Wire Harness structured JSON extraction endpoint
  app.post('/api/harness-to-3d', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const fileName =
      typeof body.fileName === 'string' && body.fileName.trim()
        ? body.fileName.trim().slice(0, 120)
        : 'harness_drawing';
    const format = typeof body.format === 'string' ? body.format.toLowerCase().trim() : 'png';
    const pageNumber =
      typeof body.pageNumber === 'number' && Number.isFinite(body.pageNumber)
        ? Math.max(1, Math.min(500, Math.round(body.pageNumber)))
        : 1;
    const dataUrl = typeof body.dataUrl === 'string' ? body.dataUrl : undefined;

    if (!ALLOWED_FORMATS.has(format)) {
      res.status(400).json({
        error: 'UNSUPPORTED_FORMAT',
        message: 'Format file tidak didukung untuk ekstraksi harness.',
      });
      return;
    }

    const harnessUrl = validateEnvProviderUrl(process.env.HARNESS_EXTRACTOR_API_URL || '');
    const harnessKey = (process.env.HARNESS_EXTRACTOR_API_KEY || '').trim();

    const sanitizeHarnessSpec = (raw: unknown) => {
      const obj = (raw ?? {}) as Record<string, unknown>;
      const rawTrunks = Array.isArray(obj.trunkSegments) ? obj.trunkSegments : [];
      const rawBranches = Array.isArray(obj.branches) ? obj.branches : [];
      const rawConns = Array.isArray(obj.connectors) ? obj.connectors : [];

      const trunkSegments = rawTrunks.slice(0, 24).map((t, idx) => {
        const seg = (t ?? {}) as Record<string, unknown>;
        return {
          id: typeof seg.id === 'string' ? seg.id.slice(0, 24) : `T${idx + 1}`,
          label: typeof seg.label === 'string' ? seg.label.slice(0, 60) : `Trunk ${idx + 1}`,
          lengthMm: Math.max(40, Math.min(5000, Number(seg.lengthMm) || 320)),
          colorHint: typeof seg.colorHint === 'string' ? seg.colorHint.slice(0, 24) : undefined,
        };
      });

      const branches = rawBranches.slice(0, 48).map((b, idx) => {
        const br = (b ?? {}) as Record<string, unknown>;
        const markers = Array.isArray(br.tapingMarkersMm)
          ? br.tapingMarkersMm
              .map((m) => Number(m))
              .filter((m) => Number.isFinite(m) && m >= 0)
              .slice(0, 12)
          : [];
        return {
          id: typeof br.id === 'string' ? br.id.slice(0, 24) : `B${idx + 1}`,
          fromNodeId: typeof br.fromNodeId === 'string' ? br.fromNodeId.slice(0, 24) : 'T1',
          toNodeId: typeof br.toNodeId === 'string' ? br.toNodeId.slice(0, 24) : `CN-${idx + 1}`,
          lengthMm: Math.max(40, Math.min(3000, Number(br.lengthMm) || 200)),
          angleDeg: Math.max(-85, Math.min(85, Number(br.angleDeg) || 45)),
          connectorCode:
            typeof br.connectorCode === 'string' ? br.connectorCode.slice(0, 24) : `CN-${idx + 1}`,
          tapingMarkersMm: markers,
          colorHint: typeof br.colorHint === 'string' ? br.colorHint.slice(0, 24) : undefined,
        };
      });

      const allowedSides = new Set(['left', 'right', 'top', 'bottom', 'center']);
      const connectors = rawConns.slice(0, 64).map((c, idx) => {
        const cn = (c ?? {}) as Record<string, unknown>;
        const sideRaw = typeof cn.side === 'string' ? cn.side.toLowerCase() : 'top';
        return {
          code: typeof cn.code === 'string' ? cn.code.slice(0, 24) : `CN-${idx + 1}`,
          label: typeof cn.label === 'string' ? cn.label.slice(0, 48) : `Konektor ${idx + 1}`,
          side: (allowedSides.has(sideRaw) ? sideRaw : 'top') as
            | 'left'
            | 'right'
            | 'top'
            | 'bottom'
            | 'center',
        };
      });

      return { trunkSegments, branches, connectors };
    };

    if (harnessUrl && dataUrl) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 45_000);
        const upstream = await fetch(harnessUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(harnessKey ? { Authorization: `Bearer ${harnessKey}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({ fileName, format, pageNumber, dataUrl }),
        });
        clearTimeout(timeout);

        if (upstream.ok) {
          const parsed = await upstream.json();
          const spec = sanitizeHarnessSpec(parsed);
          if (spec.trunkSegments.length > 0) {
            res.json({
              title: fileName.replace(/\.[^.]+$/, ''),
              sourceFile: fileName,
              extractionMode: 'external_api',
              message: `Diekstrak dari provider eksternal (${spec.trunkSegments.length} trunk, ${spec.branches.length} cabang).`,
              ...spec,
            });
            return;
          }
        }
      } catch {
        // Fall through cleanly to heuristic fallback response
      }
    }

    // Graceful fallback response directing client to run local pixel/contour heuristic analyzer
    res.json({
      title: fileName.replace(/\.[^.]+$/, ''),
      sourceFile: fileName,
      extractionMode: 'heuristic_fallback',
      message: harnessUrl
        ? 'Provider harness eksternal gagal merespons — beralih ke heuristik kontur lokal.'
        : 'Extractor eksternal belum dikonfigurasi — menggunakan heuristik kontur/garis lokal.',
      trunkSegments: [],
      branches: [],
      connectors: [],
    });
  });

  // Universal Multi-Page Wire Harness Breakdown status (never exposes secrets)
  app.get('/api/harness-breakdown/status', (_req, res) => {
    const url = validateEnvProviderUrl(
      process.env.HARNESS_BREAKDOWN_API_URL || process.env.HARNESS_EXTRACTOR_API_URL || '',
    );
    const modelConfig = resolveVisionModelConfig();
    const envAudit = getEnvAudit();
    const geminiConfigured = envAudit.hasApiKey;
    const provider = url
      ? (process.env.HARNESS_BREAKDOWN_PROVIDER || process.env.HARNESS_EXTRACTOR_PROVIDER || 'custom-harness-breakdown').trim()
      : geminiConfigured
        ? 'gemini-vision-4pass'
        : 'none';
    res.json({
      configured: Boolean(url || geminiConfigured),
      geminiConfigured,
      hasApiKey: geminiConfigured,
      keyIsPlaceholder: envAudit.keyIsPlaceholder,
      visionModel: modelConfig.primary,
      resolvedModel: modelConfig.cachedResolvedModel || modelConfig.primary,
      fallbackVisionModel: modelConfig.fallback,
      fallbackModels: modelConfig.fallbacks,
      visionModelSource: modelConfig.source,
      envAudit,
      provider,
      message: url
        ? `Extractor multi-halaman "${provider}" aktif melalui server proxy.`
        : geminiConfigured
          ? `Gemini Vision 4-Pass Bilingual (EN + JA/Kanji) aktif di server (${modelConfig.cachedResolvedModel || modelConfig.primary}).`
          : envAudit.keyIsPlaceholder
            ? 'GEMINI_API_KEY di server masih placeholder ("MY_GEMINI_API_KEY"). Perbarui di panel Settings > Secrets.'
            : 'GEMINI_API_KEY dan HARNESS_BREAKDOWN_API_URL belum tersedia di server.',
    });
  });

  // Internal multi-candidate 1-pass text-only sanity check (no image / inlineData, zero secret leakage)
  app.get('/api/harness-breakdown/sanity', async (_req, res) => {
    const result = await runTextOnlySanityCheck(undefined, { bypassCache: true });
    res.status(result.ok ? 200 : result.status).json(result);
  });

  // Universal Multi-Page Wire Harness Breakdown & BOM extraction endpoint
  app.post('/api/harness-breakdown', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const docId =
      typeof body.doc_id === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(body.doc_id)
        ? body.doc_id
        : `doc_${crypto.randomBytes(6).toString('hex')}`;
    const fileName =
      typeof body.source_file_name === 'string' && body.source_file_name.trim()
        ? body.source_file_name.trim().slice(0, 140)
        : 'harness_drawing';
    const format = typeof body.format === 'string' ? body.format.toLowerCase().trim() : 'pdf';
    const pageCount =
      typeof body.page_count === 'number' && Number.isFinite(body.page_count)
        ? Math.max(1, Math.min(200, Math.round(body.page_count)))
        : 1;
    const rawPages = Array.isArray(body.pages) ? body.pages.slice(0, 8) : [];

    if (!ALLOWED_FORMATS.has(format)) {
      res.status(400).json({
        error: 'UNSUPPORTED_FORMAT',
        message: 'Format file tidak didukung untuk breakdown harness.',
      });
      return;
    }

    const pages = rawPages
      .map((p, idx) => {
        const obj = (p ?? {}) as Record<string, unknown>;
        const rawTiles = (obj.tiles ?? {}) as Record<string, unknown>;
        const safeTile = (k: string) =>
          typeof rawTiles[k] === 'string' ? (rawTiles[k] as string) : undefined;
        return {
          pageNumber:
            typeof obj.pageNumber === 'number' && Number.isFinite(obj.pageNumber)
              ? Math.max(1, Math.round(obj.pageNumber))
              : idx + 1,
          dataUrl: typeof obj.dataUrl === 'string' ? obj.dataUrl : '',
          text: typeof obj.text === 'string' ? obj.text.slice(0, 40000) : '',
          tiles: {
            titleBlock: safeTile('titleBlock'),
            topLeft: safeTile('topLeft'),
            topRight: safeTile('topRight'),
            bottomLeft: safeTile('bottomLeft'),
            bottomRight: safeTile('bottomRight'),
          },
        };
      })
      .filter((p) => p.dataUrl || p.text);

    const pdfBase64 = typeof body.pdf_base64 === 'string' ? body.pdf_base64 : undefined;

    if (pages.length === 0 && !pdfBase64) {
      res.status(400).json({
        error: 'INVALID_INPUT',
        message: 'Tidak ada halaman gambar/teks atau dokumen PDF yang diterima untuk ekstraksi harness.',
        retryable: false,
      });
      return;
    }

    const apiUrl = validateEnvProviderUrl(
      process.env.HARNESS_BREAKDOWN_API_URL || process.env.HARNESS_EXTRACTOR_API_URL || '',
    );
    const apiKey = (
      process.env.HARNESS_BREAKDOWN_API_KEY ||
      process.env.HARNESS_EXTRACTOR_API_KEY ||
      ''
    ).trim();

    const clampConfidence = (val: unknown): 'high' | 'medium' | 'needs_review' => {
      if (val === 'high' || val === 'medium' || val === 'needs_review') return val;
      if (typeof val === 'number') {
        if (val >= 0.85) return 'high';
        if (val >= 0.55) return 'medium';
      }
      return 'needs_review';
    };

    const allowedCategories = new Set([
      'taping',
      'corrugated_tube',
      'tag',
      'cap',
      'seal',
      'clip',
      'other',
    ]);
    const allowedOtherCategories = new Set([
      'supplier_part',
      'wire_color_spec',
      'material_tube',
      'remark_note',
      'tag_stamp',
      'reference_no',
      'japanese_label',
      'other',
    ]);
    const allowedSides = new Set(['left', 'right', 'top', 'bottom', 'center']);

    const sanitizeBreakdownPayload = (raw: unknown) => {
      const obj = (raw ?? {}) as Record<string, unknown>;
      const sum = (obj.summary ?? {}) as Record<string, unknown>;
      const rawWires = Array.isArray(obj.wires) ? obj.wires : [];
      const rawConnectors = Array.isArray(obj.connectors) ? obj.connectors : [];
      const rawMaterials = Array.isArray(obj.materials) ? obj.materials : [];
      const rawOtherCodes = Array.isArray(obj.other_codes)
        ? obj.other_codes
        : Array.isArray(obj.annotations)
          ? obj.annotations
          : [];
      const rawTopo = (obj.topology ?? {}) as Record<string, unknown>;

      const s = (v: unknown, max = 200, fallback = ''): string =>
        typeof v === 'string' ? v.trim().slice(0, max) : fallback;
      const n = (v: unknown, min: number, max: number, fallback: number): number => {
        const num = Number(v);
        if (!Number.isFinite(num)) return fallback;
        return Math.max(min, Math.min(max, num));
      };

      const wires = rawWires.slice(0, 1000).map((w, idx) => {
        const row = (w ?? {}) as Record<string, unknown>;
        return {
          id: s(row.id, 32, `w_${idx + 1}`),
          no: s(row.no, 32, String(idx + 1)),
          color_type_size: s(row.color_type_size, 80, 'needs_review'),
          twist: s(row.twist, 32, '-'),
          from_con: s(row.from_con, 48, 'needs_review'),
          from_terminal: s(row.from_terminal, 60, '-'),
          from_plating: s(row.from_plating, 40, '-'),
          from_seal: s(row.from_seal, 48, '-'),
          to_con: s(row.to_con, 48, 'needs_review'),
          to_terminal: s(row.to_terminal, 60, '-'),
          to_plating: s(row.to_plating, 40, '-'),
          to_seal: s(row.to_seal, 48, '-'),
          raw_text: s(row.raw_text, 240, ''),
          confidence: clampConfidence(row.confidence),
          source_page: Math.round(n(row.source_page, 1, pageCount, 1)),
        };
      });

      const connectors = rawConnectors.slice(0, 400).map((c, idx) => {
        const row = (c ?? {}) as Record<string, unknown>;
        return {
          id: s(row.id, 32, `c_${idx + 1}`),
          con_name: s(row.con_name, 60, `CON_${idx + 1}`),
          manufacturer: s(row.manufacturer, 60, '-'),
          housing_part_no: s(row.housing_part_no, 80, 'needs_review'),
          terminal_part_no: s(row.terminal_part_no, 80, '-'),
          wire_size: s(row.wire_size, 48, '-'),
          harness_seal: s(row.harness_seal, 60, '-'),
          retainer_lock_plate: s(row.retainer_lock_plate, 60, '-'),
          sealing_plug: s(row.sealing_plug, 60, '-'),
          other: s(row.other, 120, '-'),
          qty: Math.round(n(row.qty, 1, 9999, 1)),
          raw_text: s(row.raw_text, 240, ''),
          confidence: clampConfidence(row.confidence),
          source_page: Math.round(n(row.source_page, 1, pageCount, 1)),
        };
      });

      const materials = rawMaterials.slice(0, 500).map((m, idx) => {
        const row = (m ?? {}) as Record<string, unknown>;
        const cat = s(row.category, 32, 'other').toLowerCase();
        return {
          id: s(row.id, 32, `m_${idx + 1}`),
          category: allowedCategories.has(cat) ? cat : 'other',
          name: s(row.name, 120, `Item ${idx + 1}`),
          part_no: s(row.part_no, 80, 'needs_review'),
          color: s(row.color, 40, '-'),
          angle: s(row.angle, 48, '-'),
          count: Math.round(n(row.count, 1, 9999, 1)),
          raw_text: s(row.raw_text, 240, ''),
          confidence: clampConfidence(row.confidence),
          source_page: Math.round(n(row.source_page, 1, pageCount, 1)),
        };
      });

      const other_codes = rawOtherCodes.slice(0, 600).map((o, idx) => {
        const row = (o ?? {}) as Record<string, unknown>;
        const cat = s(row.category, 32, 'other').toLowerCase();
        return {
          id: s(row.id, 32, `oc_${idx + 1}`),
          code: s(row.code, 100, ''),
          category: allowedOtherCategories.has(cat) ? cat : 'other',
          label: s(row.label, 120, 'Kode / Catatan'),
          raw_text: s(row.raw_text, 320, ''),
          translation_en: s(row.translation_en, 240, ''),
          source_page: Math.round(n(row.source_page, 1, pageCount, 1)),
          confidence: clampConfidence(row.confidence),
        };
      });

      const rawTrunks = Array.isArray(rawTopo.trunk_segments) ? rawTopo.trunk_segments : [];
      let cursor = 0;
      const trunk_segments = rawTrunks.slice(0, 40).map((t, idx) => {
        const seg = (t ?? {}) as Record<string, unknown>;
        const len = n(seg.length_mm ?? seg.lengthMm, 40, 8000, 320);
        const fromX = typeof seg.from_x_mm === 'number' ? seg.from_x_mm : cursor;
        const toX = typeof seg.to_x_mm === 'number' ? seg.to_x_mm : fromX + len;
        cursor = toX;
        return {
          id: s(seg.id, 32, `T${idx + 1}`),
          label: s(seg.label, 80, `Trunk ${idx + 1}`),
          length_mm: len,
          color_hint: s(seg.color_hint ?? seg.colorHint, 32) || undefined,
          bundle_radius:
            typeof seg.bundle_radius === 'number' ? n(seg.bundle_radius, 0.03, 0.25, 0.08) : undefined,
          from_x_mm: fromX,
          to_x_mm: toX,
        };
      });

      const rawBranches = Array.isArray(rawTopo.branches) ? rawTopo.branches : [];
      const branches = rawBranches.slice(0, 80).map((b, idx) => {
        const br = (b ?? {}) as Record<string, unknown>;
        const code = s(br.connector_code ?? br.connectorCode ?? br.to_node_id, 48, '');
        return {
          id: s(br.id, 32, `B${idx + 1}`),
          from_node_id: s(br.from_node_id ?? br.fromNodeId, 32, 'T1'),
          to_node_id: s(br.to_node_id ?? br.toNodeId, 48, code || `B${idx + 1}`),
          length_mm: n(br.length_mm ?? br.lengthMm, 40, 5000, 200),
          angle_deg: n(br.angle_deg ?? br.angleDeg, -175, 175, 45),
          connector_code: code,
          color_hint: s(br.color_hint ?? br.colorHint, 32) || undefined,
          bundle_radius:
            typeof br.bundle_radius === 'number' ? n(br.bundle_radius, 0.02, 0.14, 0.042) : undefined,
        };
      });

      const rawMarkers = Array.isArray(rawTopo.taping_markers) ? rawTopo.taping_markers : [];
      const taping_markers = rawMarkers.slice(0, 160).map((tm, idx) => {
        const m = (tm ?? {}) as Record<string, unknown>;
        const cat = s(m.category, 24, 'taping').toLowerCase();
        return {
          id: s(m.id, 32, `tm_${idx + 1}`),
          target_id: s(m.target_id, 32, branches[0]?.id || trunk_segments[0]?.id || 'T1'),
          offset_mm: n(m.offset_mm, 10, 5000, 80),
          category: ['taping', 'corrugated_tube', 'clip', 'tag'].includes(cat) ? cat : 'taping',
          label: s(m.label, 60) || undefined,
          color: s(m.color, 24) || undefined,
        };
      });

      const rawConnPos = Array.isArray(rawTopo.connectors_pos) ? rawTopo.connectors_pos : [];
      const connectors_pos = rawConnPos.slice(0, 120).map((cp, idx) => {
        const c = (cp ?? {}) as Record<string, unknown>;
        const sideRaw = s(c.side, 16, 'top').toLowerCase();
        return {
          code: s(c.code, 48, `CON_${idx + 1}`),
          label: s(c.label, 80, `Konektor ${idx + 1}`),
          side: allowedSides.has(sideRaw) ? sideRaw : 'top',
          x_mm: n(c.x_mm, -5000, 5000, 0),
          y_mm: n(c.y_mm, -5000, 5000, 0),
          z_mm: n(c.z_mm, -5000, 5000, 0),
        };
      });

      const notes = Array.isArray(sum.notes)
        ? sum.notes.slice(0, 40).map((nt) => s(nt, 300)).filter(Boolean)
        : [];

      return {
        summary: {
          doc_id: docId,
          drawing_no: s(sum.drawing_no, 60, ''),
          assy_no: s(sum.assy_no, 60, ''),
          rev_no: s(sum.rev_no, 24, 'R0'),
          source_file_name: fileName,
          page_count: pageCount,
          total_wire: wires.length || Math.round(n(sum.total_wire, 0, 5000, 0)),
          notes,
          extraction_mode: 'external_api' as const,
          updated_at: new Date().toISOString(),
        },
        wires,
        connectors,
        materials,
        other_codes,
        topology: {
          units: 'mm' as const,
          trunk_segments,
          branches,
          taping_markers,
          connectors_pos,
        },
      };
    };

    // 1. Optional custom external endpoint if explicitly configured via env var
    if (apiUrl) {
      try {
        const controller = new AbortController();
        const timeout = setTimeout(() => controller.abort(), 90_000);
        const upstream = await fetch(apiUrl.toString(), {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
          },
          signal: controller.signal,
          body: JSON.stringify({
            doc_id: docId,
            source_file_name: fileName,
            format,
            page_count: pageCount,
            pages,
          }),
        });
        clearTimeout(timeout);

        if (upstream.ok) {
          const parsed = await upstream.json();
          const sanitized = sanitizeBreakdownPayload(parsed);
          res.json(sanitized);
          return;
        }
      } catch {
        // Fall through to built-in server-side Gemini Vision 4-Pass extractor
      }
    }

    // 2. Primary Built-in 4-Pass Bilingual (EN + JA/Kanji) Gemini Vision Extractor
    // Supports tiled high-res PNG/JPEG images AND native PDF fallback if browser canvas was blank/failed
    try {
      const result = await extractHarnessWithGeminiVision({
        docId,
        fileName,
        pageCount,
        pages,
        pdfBase64,
      });
      res.json(result);
    } catch (err) {
      const apiKeyValue = (process.env.GEMINI_API_KEY || '').trim();
      const sanitizeMsg = (msg: string) => {
        let out = msg;
        if (apiKeyValue && apiKeyValue.length > 6) {
          out = out.split(apiKeyValue).join('[REDACTED]');
        }
        return out.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]').slice(0, 420);
      };

      const rawMessage = sanitizeMsg(
        err instanceof Error ? err.message : 'Ekstraksi Gemini Vision gagal.',
      );
      const errObj = (err ?? {}) as {
        statusCode?: number;
        code?: string;
        retryable?: boolean;
        sanityCheck?: {
          ok: boolean;
          model: string;
          hasApiKey: boolean;
          status: number;
          diagnosis: string;
        };
      };
      const isAuthErr =
        errObj.statusCode === 401 ||
        errObj.statusCode === 403 ||
        errObj.code === 'API_KEY_INVALID' ||
        /API_KEY|PERMISSION_DENIED|401|403/i.test(rawMessage);
      const isQuotaErr =
        errObj.statusCode === 429 ||
        errObj.code === 'QUOTA_EXCEEDED' ||
        /RESOURCE_EXHAUSTED|429|quota/i.test(rawMessage);
      const isBadRequest =
        !isAuthErr &&
        (errObj.statusCode === 400 ||
          errObj.code === 'BAD_REQUEST_PAYLOAD' ||
          errObj.code === 'API_CONFIG_400' ||
          errObj.code === 'EMPTY_OR_INVALID_IMAGE' ||
          /INVALID_ARGUMENT|\b400\b|API error occurred/i.test(rawMessage));

      const responseStatus = isAuthErr
        ? 403
        : isQuotaErr
          ? 429
          : isBadRequest
            ? 400
            : errObj.statusCode && errObj.statusCode >= 400
              ? errObj.statusCode
              : 502;

      const responseCode = isAuthErr
        ? 'API_KEY_INVALID'
        : isQuotaErr
          ? 'QUOTA_EXCEEDED'
          : errObj.code || (isBadRequest ? 'BAD_REQUEST_PAYLOAD' : 'VISION_EXTRACTION_FAILED');

      const modelConfig = resolveVisionModelConfig();
      console.error('[/api/harness-breakdown] Error:', {
        docId,
        fileName,
        format,
        pageCount,
        pagesReceived: pages.length,
        model: modelConfig.primary,
        hasApiKey: Boolean(apiKeyValue),
        status: responseStatus,
        code: responseCode,
        textOnlySanityOk: errObj.sanityCheck?.ok,
        textOnlyDiagnosis: errObj.sanityCheck?.diagnosis,
        message: rawMessage,
      });

      const retryable =
        typeof errObj.retryable === 'boolean'
          ? errObj.retryable
          : !isAuthErr && errObj.code !== 'EMPTY_OR_INVALID_IMAGE';

      res.status(responseStatus).json({
        error: responseCode,
        status: responseStatus,
        model: modelConfig.primary,
        hasApiKey: Boolean(apiKeyValue),
        sanityCheck: errObj.sanityCheck,
        message: isAuthErr
          ? 'Kunci API Gemini tidak valid atau belum aktif. Periksa panel Settings > Secrets.'
          : isQuotaErr
            ? 'Kuota Gemini API sementara terlampaui (429). Silakan coba beberapa saat lagi atau periksa billing di Settings > Secrets.'
            : isBadRequest && errObj.code !== 'EMPTY_OR_INVALID_IMAGE'
              ? /^Pass [A-D]/i.test(rawMessage)
                ? rawMessage
                : `Pass A 400: cek model/schema di log server (${rawMessage})`
              : rawMessage,
        retryable,
      });
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distPath, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build output tidak ditemukan.');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Drawing-to-3D Animator server listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
