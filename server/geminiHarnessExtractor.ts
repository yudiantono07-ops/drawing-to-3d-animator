import { GoogleGenAI } from '@google/genai';

export interface IncomingPageTiles {
  titleBlock?: string;
  topLeft?: string;
  topRight?: string;
  bottomLeft?: string;
  bottomRight?: string;
}

export interface IncomingHarnessPage {
  pageNumber: number;
  dataUrl: string;
  text: string;
  tiles?: IncomingPageTiles;
}

export interface ExtractedHarnessPayload {
  summary: {
    doc_id: string;
    drawing_no: string;
    assy_no: string;
    rev_no: string;
    source_file_name: string;
    page_count: number;
    total_wire: number;
    notes: string[];
    extraction_mode: 'gemini_vision';
    extraction_passes: string[];
    extraction_warning?: string;
    updated_at: string;
  };
  wires: Array<{
    id: string;
    no: string;
    color_type_size: string;
    twist: string;
    from_con: string;
    from_terminal: string;
    from_plating: string;
    from_seal: string;
    to_con: string;
    to_terminal: string;
    to_plating: string;
    to_seal: string;
    raw_text: string;
    confidence: 'high' | 'medium' | 'needs_review';
    source_page: number;
  }>;
  connectors: Array<{
    id: string;
    con_name: string;
    manufacturer: string;
    housing_part_no: string;
    terminal_part_no: string;
    wire_size: string;
    harness_seal: string;
    retainer_lock_plate: string;
    sealing_plug: string;
    other: string;
    qty: number;
    raw_text: string;
    confidence: 'high' | 'medium' | 'needs_review';
    source_page: number;
  }>;
  materials: Array<{
    id: string;
    category: 'taping' | 'corrugated_tube' | 'tag' | 'cap' | 'seal' | 'clip' | 'other';
    name: string;
    part_no: string;
    color: string;
    angle: string;
    count: number;
    raw_text: string;
    confidence: 'high' | 'medium' | 'needs_review';
    source_page: number;
  }>;
  other_codes: Array<{
    id: string;
    code: string;
    category:
      | 'supplier_part'
      | 'wire_color_spec'
      | 'material_tube'
      | 'remark_note'
      | 'tag_stamp'
      | 'reference_no'
      | 'japanese_label'
      | 'other';
    label: string;
    raw_text: string;
    translation_en: string;
    source_page: number;
    confidence: 'high' | 'medium' | 'needs_review';
  }>;
  topology: {
    units: 'mm';
    trunk_segments: Array<{
      id: string;
      label: string;
      length_mm: number;
      color_hint?: string;
      bundle_radius?: number;
      from_x_mm: number;
      to_x_mm: number;
    }>;
    branches: Array<{
      id: string;
      from_node_id: string;
      to_node_id: string;
      length_mm: number;
      angle_deg: number;
      connector_code: string;
      color_hint?: string;
      bundle_radius?: number;
    }>;
    taping_markers: Array<{
      id: string;
      target_id: string;
      offset_mm: number;
      category: 'taping' | 'corrugated_tube' | 'clip' | 'tag';
      label?: string;
      color?: string;
    }>;
    connectors_pos: Array<{
      code: string;
      label: string;
      side: 'left' | 'right' | 'top' | 'bottom' | 'center';
      x_mm: number;
      y_mm: number;
      z_mm: number;
    }>;
  };
}

const DEFAULT_VISION_MODEL = 'gemini-helium';
const DEFAULT_FALLBACK_MODELS = ['gemini-3.5-flash-lite', 'gemini-4-hydrogen'];
const DEPRECATED_MODEL_RE = /^(gemini-1\.5-|gemini-2\.0-|gemini-pro$)/i;
const RESOLVED_MODEL_CACHE_TTL_MS = 5 * 60 * 1000;

let resolvedModelCache: {
  model: string;
  source: 'primary' | 'fallback';
  expiresAt: number;
} | null = null;

function normalizeModelId(raw: string): string {
  return raw.replace(/^models\//i, '').trim();
}

const PLACEHOLDER_KEY_RE = /^(MY_GEMINI_API_KEY|YOUR_.*|REPLACE_.*|TODO.*|CHANGE_ME.*|INSERT_.*)$/i;

function isPlaceholderApiKey(raw: string): boolean {
  const key = raw.trim();
  if (!key) return false;
  return PLACEHOLDER_KEY_RE.test(key);
}

export function getEnvAudit() {
  const geminiKey = (process.env.GEMINI_API_KEY || '').trim();
  const googleKey = (process.env.GOOGLE_API_KEY || '').trim();
  const geminiIsPlaceholder = isPlaceholderApiKey(geminiKey);
  const hasUsableGeminiKey = Boolean(geminiKey) && !geminiIsPlaceholder;
  const customBaseUrl = Boolean(
    (process.env.GEMINI_BASE_URL || process.env.GOOGLE_GENAI_BASE_URL || '').trim(),
  );
  const customApiVersion = Boolean(
    (process.env.GEMINI_API_VERSION || process.env.GOOGLE_GENAI_API_VERSION || '').trim(),
  );
  const fallbackRaw = (process.env.GEMINI_FALLBACK_MODELS || '').trim();
  return {
    hasApiKey: hasUsableGeminiKey,
    keyIsPlaceholder: geminiIsPlaceholder,
    hasGoogleApiKey: Boolean(googleKey),
    hasKeyConflict: Boolean(hasUsableGeminiKey && googleKey && geminiKey !== googleKey),
    hasCustomBaseUrl: customBaseUrl,
    hasCustomApiVersion: customApiVersion,
    fallbackModelsSource: fallbackRaw ? ('env' as const) : ('default' as const),
  };
}

export function resolveVisionModelConfig(): {
  primary: string;
  fallback: string;
  fallbacks: string[];
  candidates: string[];
  cachedResolvedModel: string | null;
  source: 'env' | 'default';
} {
  const rawPrimary = (process.env.GEMINI_VISION_MODEL || '').trim();
  const normPrimary = normalizeModelId(rawPrimary);
  let primary = DEFAULT_VISION_MODEL;
  let source: 'env' | 'default' = 'default';

  if (normPrimary && !DEPRECATED_MODEL_RE.test(normPrimary)) {
    primary = normPrimary;
    source = 'env';
  } else if (normPrimary && DEPRECATED_MODEL_RE.test(normPrimary)) {
    console.warn('[VisionExtractor] GEMINI_VISION_MODEL deprecated diabaikan, fallback ke default:', {
      ignoredModel: normPrimary,
      fallbackModel: DEFAULT_VISION_MODEL,
    });
  }

  const rawFallbacks = (process.env.GEMINI_FALLBACK_MODELS || '')
    .split(',')
    .map((m) => normalizeModelId(m))
    .filter((m) => Boolean(m) && !DEPRECATED_MODEL_RE.test(m));

  const fallbacks: string[] = [];
  for (const m of [...rawFallbacks, ...DEFAULT_FALLBACK_MODELS, DEFAULT_VISION_MODEL]) {
    if (m && m !== primary && !fallbacks.includes(m)) {
      fallbacks.push(m);
    }
  }

  const now = Date.now();
  const cachedResolvedModel =
    resolvedModelCache && resolvedModelCache.expiresAt > now
      ? resolvedModelCache.model
      : null;

  const candidates: string[] = [];
  if (cachedResolvedModel) candidates.push(cachedResolvedModel);
  if (!candidates.includes(primary)) candidates.push(primary);
  for (const fb of fallbacks) {
    if (!candidates.includes(fb)) candidates.push(fb);
  }

  return {
    primary,
    fallback: fallbacks[0] || DEFAULT_VISION_MODEL,
    fallbacks,
    candidates,
    cachedResolvedModel,
    source,
  };
}

function recordResolvedModel(model: string, primary: string) {
  resolvedModelCache = {
    model,
    source: model === primary ? 'primary' : 'fallback',
    expiresAt: Date.now() + RESOLVED_MODEL_CACHE_TTL_MS,
  };
}

export function clearResolvedModelCache() {
  resolvedModelCache = null;
}

function hasGeminiApiKey(): boolean {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  return Boolean(key) && !isPlaceholderApiKey(key);
}

const SYSTEM_INSTRUCTION = `You are a precision bilingual (English + Japanese Kanji/Katakana/Hiragana) automotive & industrial wire harness engineering drawing OCR & BOM extractor.
Strict rules:
1. Extract EVERY visible code, part number, connector name, wire row, material item, stamp, remark, and Japanese label verbatim. Preserve Japanese Kanji/Katakana/Hiragana exactly as printed.
2. NEVER invent fake placeholder connector codes like "CN-01", "CN-02", "CN-03", "CN-04" unless those exact strings are literally printed in the drawing.
3. If a table field is unreadable or blurred, set that field to "needs_review" and confidence to "needs_review" instead of guessing.
4. If a section truly does not exist on the page, return an empty array [].
5. Always return valid JSON strictly conforming to the requested schema.`;

type ImageBlock = { type: 'image'; mime_type: 'image/png' | 'image/jpeg'; data: string };
type DocumentBlock = { type: 'document'; mime_type: 'application/pdf'; data: string };
type TextBlock = { type: 'text'; text: string };
type InputBlock = ImageBlock | DocumentBlock | TextBlock;

const MAX_IMAGE_BYTES = 4.5 * 1024 * 1024;
const MAX_PDF_BYTES = 12 * 1024 * 1024;
const MAX_PASS_TOTAL_BYTES = 14 * 1024 * 1024;
const MIN_IMAGE_BYTES = 200;

interface ValidatedImage {
  mime_type: 'image/png' | 'image/jpeg';
  data: string;
  byteLength: number;
}

class VisionPassError extends Error {
  statusCode: number;
  code: string;
  retryable: boolean;
  sanityCheck?: SanityCheckResult;

  constructor(
    message: string,
    options: {
      statusCode: number;
      code: string;
      retryable: boolean;
      sanityCheck?: SanityCheckResult;
    },
  ) {
    super(message);
    this.name = 'VisionPassError';
    this.statusCode = options.statusCode;
    this.code = options.code;
    this.retryable = options.retryable;
    this.sanityCheck = options.sanityCheck;
  }
}

export interface SanityCandidateResult {
  model: string;
  ok: boolean;
  status: number;
  errorCode?: string;
  errName?: string;
  latencyMs: number;
  message: string;
}

export interface SanityCheckResult {
  ok: boolean;
  model: string;
  resolvedModel: string | null;
  hasApiKey: boolean;
  status: number;
  errName?: string;
  errCode?: string;
  message: string;
  latencyMs: number;
  diagnosis:
    | 'ok'
    | 'fallback_ok'
    | 'api_config_error'
    | 'api_key_missing'
    | 'api_key_placeholder'
    | 'upstream_error';
  candidates: SanityCandidateResult[];
  envAudit: ReturnType<typeof getEnvAudit>;
  checkedAt: string;
}

function redactSecrets(text: string): string {
  const key = (process.env.GEMINI_API_KEY || '').trim();
  let safe = text || '';
  if (key && key.length > 6) {
    safe = safe.split(key).join('[REDACTED]');
  }
  return safe.replace(/AIza[0-9A-Za-z_-]{20,}/g, '[REDACTED]').slice(0, 420);
}

function hasValidMagicBytes(buf: Buffer, mime: 'image/png' | 'image/jpeg'): boolean {
  if (buf.length < 12) return false;
  if (mime === 'image/png') {
    return (
      buf[0] === 0x89 &&
      buf[1] === 0x50 &&
      buf[2] === 0x4e &&
      buf[3] === 0x47
    );
  }
  // JPEG SOI marker: FF D8 FF
  return buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff;
}

function validateAndNormalizeImage(
  dataUrl: string | undefined,
  label: string,
): ValidatedImage | null {
  if (!dataUrl || typeof dataUrl !== 'string') return null;
  const trimmed = dataUrl.trim();
  if (!trimmed) return null;

  const match = trimmed.match(/^data:([^;,]+);base64,([\s\S]+)$/i);
  if (!match) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (format dataUrl tidak valid):', label);
    return null;
  }

  const rawMime = match[1].trim().toLowerCase();
  const mime_type: 'image/png' | 'image/jpeg' | null =
    rawMime === 'image/png'
      ? 'image/png'
      : rawMime === 'image/jpeg' || rawMime === 'image/jpg'
        ? 'image/jpeg'
        : null;

  if (!mime_type) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (mimeType tidak didukung):', {
      label,
      mimeType: rawMime,
    });
    return null;
  }

  const cleanBase64 = match[2].replace(/\s+/g, '');
  if (!cleanBase64 || !/^[A-Za-z0-9+/=]+$/.test(cleanBase64)) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (base64 kosong/rusak):', label);
    return null;
  }

  const buf = Buffer.from(cleanBase64, 'base64');
  if (buf.length < MIN_IMAGE_BYTES) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (ukuran terlalu kecil/kosong):', {
      label,
      bytes: buf.length,
    });
    return null;
  }

  if (buf.length > MAX_IMAGE_BYTES) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (melebihi batas 4.5 MB):', {
      label,
      sizeKB: Math.round(buf.length / 1024),
    });
    return null;
  }

  if (!hasValidMagicBytes(buf, mime_type)) {
    console.warn('[VisionExtractor] Tile/gambar dilewati (header biner PNG/JPEG tidak valid):', {
      label,
      mimeType: mime_type,
    });
    return null;
  }

  return { mime_type, data: cleanBase64, byteLength: buf.length };
}

function validatePdfBase64(pdfBase64: string | undefined): { data: string; byteLength: number } | null {
  if (!pdfBase64 || typeof pdfBase64 !== 'string') return null;
  const trimmed = pdfBase64.trim().replace(/^data:application\/pdf;base64,/i, '').replace(/\s+/g, '');
  if (!trimmed || !/^[A-Za-z0-9+/=]+$/.test(trimmed)) return null;
  const buf = Buffer.from(trimmed, 'base64');
  if (buf.length < 100 || buf.length > MAX_PDF_BYTES) {
    console.warn('[VisionExtractor] PDF fallback dilewati (ukuran di luar batas):', {
      sizeKB: Math.round(buf.length / 1024),
    });
    return null;
  }
  const header = buf.subarray(0, 5).toString('ascii');
  if (header !== '%PDF-') {
    console.warn('[VisionExtractor] PDF fallback dilewati (header %PDF- tidak valid).');
    return null;
  }
  return { data: trimmed, byteLength: buf.length };
}

function getGeminiClient(): GoogleGenAI {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) {
    throw new VisionPassError(
      'GEMINI_API_KEY belum tersedia di environment server. Periksa panel Settings > Secrets.',
      { statusCode: 503, code: 'API_KEY_MISSING', retryable: false },
    );
  }
  if (isPlaceholderApiKey(apiKey)) {
    throw new VisionPassError(
      'GEMINI_API_KEY di server masih berisi placeholder ("MY_GEMINI_API_KEY"). Pilih atau perbarui API key aktif di panel Settings > Secrets, lalu mulai ulang preview.',
      { statusCode: 403, code: 'API_KEY_INVALID', retryable: false },
    );
  }
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

function safeStr(v: unknown, max = 180, fallback = ''): string {
  if (typeof v !== 'string') return fallback;
  return v.trim().slice(0, max);
}

function safeNum(v: unknown, min: number, max: number, fallback: number): number {
  const num = Number(v);
  if (!Number.isFinite(num)) return fallback;
  return Math.max(min, Math.min(max, num));
}

function safeConfidence(v: unknown): 'high' | 'medium' | 'needs_review' {
  if (v === 'high' || v === 'medium' || v === 'needs_review') return v;
  if (typeof v === 'number') {
    if (v >= 0.85) return 'high';
    if (v >= 0.55) return 'medium';
  }
  return 'needs_review';
}

function parseJsonResponse<T>(rawText: string | undefined): T {
  const trimmed = (rawText || '').trim();
  if (!trimmed) {
    throw new Error('Model Vision mengembalikan respons kosong.');
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    const fence =
      trimmed.match(/```json\s*([\s\S]*?)\s*```/i) || trimmed.match(/(\{[\s\S]*\})/);
    if (fence && fence[1]) {
      return JSON.parse(fence[1]) as T;
    }
    throw new Error('Respons JSON dari Vision API tidak valid.');
  }
}

function summarizeInputPayload(input: InputBlock[]) {
  let imageCount = 0;
  let documentCount = 0;
  let totalImageBytes = 0;
  let textChars = 0;
  let primaryMimeType = 'none';
  let primaryBase64Length = 0;
  const mimeTypes = new Set<string>();
  for (const block of input) {
    if (block.type === 'image') {
      imageCount += 1;
      totalImageBytes += Math.floor((block.data.length * 3) / 4);
      mimeTypes.add(block.mime_type);
      if (primaryMimeType === 'none') {
        primaryMimeType = block.mime_type;
        primaryBase64Length = block.data.length;
      }
    } else if (block.type === 'document') {
      documentCount += 1;
      totalImageBytes += Math.floor((block.data.length * 3) / 4);
      mimeTypes.add(block.mime_type);
      if (primaryMimeType === 'none') {
        primaryMimeType = block.mime_type;
        primaryBase64Length = block.data.length;
      }
    } else {
      textChars += block.text.length;
    }
  }
  return {
    imageCount,
    documentCount,
    mimeType: primaryMimeType,
    base64Length: primaryBase64Length,
    totalImageKB: Math.round(totalImageBytes / 1024),
    textChars,
    mimeTypes: Array.from(mimeTypes),
  };
}

function extractErrorMeta(err: unknown, extraResponseBody = ''): {
  status: number;
  code: string;
  errName: string;
  errCode: string;
  message: string;
  isAuth: boolean;
  isBadRequest: boolean;
  isNotFound: boolean;
  isQuota: boolean;
  isServer: boolean;
} {
  const e = (err ?? {}) as Record<string, unknown>;
  const nestedErr = (e.error ?? {}) as Record<string, unknown>;
  const cause = (e.cause ?? {}) as Record<string, unknown>;
  const errName =
    err instanceof Error && err.name
      ? err.name
      : typeof e.name === 'string' && e.name
        ? e.name
        : 'Error';
  const errCodeRaw =
    typeof e.code === 'string' || typeof e.code === 'number'
      ? String(e.code)
      : typeof nestedErr.code === 'string' || typeof nestedErr.code === 'number'
        ? String(nestedErr.code)
        : typeof cause.code === 'string'
          ? cause.code
          : '';
  const bodyStr = typeof e.body === 'string' ? e.body : '';
  const parts = [
    extraResponseBody,
    bodyStr,
    err instanceof Error ? err.message : typeof err === 'string' ? err : '',
    typeof nestedErr.message === 'string' ? nestedErr.message : '',
    typeof e.statusText === 'string' ? e.statusText : '',
    typeof cause.message === 'string' ? cause.message : '',
  ].filter(Boolean);
  const rawMessage = redactSecrets(parts.join(' | ') || String(err));
  const numericStatus = Number(
    e.status ??
      e.statusCode ??
      (e.response as Record<string, unknown> | undefined)?.status ??
      ((e.httpMeta as Record<string, unknown> | undefined)?.response as Record<string, unknown> | undefined)
        ?.status ??
      0,
  );
  const combined = `${errCodeRaw} ${rawMessage}`;
  const isAuth =
    numericStatus === 401 ||
    numericStatus === 403 ||
    /API_KEY_INVALID|API key not valid|API_KEY|PERMISSION_DENIED|UNAUTHENTICATED|401|403/i.test(
      combined,
    );
  const isQuota = numericStatus === 429 || /RESOURCE_EXHAUSTED|429|quota/i.test(combined);
  const isNotFound = numericStatus === 404 || /NOT_FOUND|\b404\b/i.test(combined);
  const isBadRequest =
    !isAuth &&
    (numericStatus === 400 ||
      /INVALID_ARGUMENT|\b400\b|API error occurred/i.test(combined));
  const isServer =
    numericStatus >= 500 || /\b50\d\b|INTERNAL|UNAVAILABLE|DEADLINE_EXCEEDED/i.test(rawMessage);

  const status = Number.isFinite(numericStatus) && numericStatus >= 400
    ? numericStatus
    : isAuth
      ? 403
      : isQuota
        ? 429
        : isNotFound
          ? 404
          : isBadRequest
            ? 400
            : 502;

  const code = isAuth
    ? 'API_KEY_INVALID'
    : isQuota
      ? 'QUOTA_EXCEEDED'
      : isNotFound
        ? 'MODEL_NOT_FOUND'
        : isBadRequest
          ? 'BAD_REQUEST_PAYLOAD'
          : isServer
            ? 'UPSTREAM_ERROR'
            : 'VISION_EXTRACTION_FAILED';

  return {
    status,
    code,
    errName,
    errCode: errCodeRaw || code,
    message: rawMessage || 'Terjadi kesalahan saat memanggil Vision API.',
    isAuth,
    isBadRequest,
    isNotFound,
    isQuota,
    isServer,
  };
}

async function extractErrorMetaAsync(err: unknown) {
  let responseBody = '';
  try {
    const httpMeta = (err as { httpMeta?: { response?: Response } } | null)?.httpMeta;
    const resp = httpMeta?.response;
    if (resp) {
      if (typeof resp.clone === 'function' && !resp.bodyUsed) {
        responseBody = (await resp.clone().text()).slice(0, 360);
      } else if (typeof resp.text === 'function' && !resp.bodyUsed) {
        responseBody = (await resp.text()).slice(0, 360);
      }
    }
  } catch {
    responseBody = '';
  }
  return extractErrorMeta(err, responseBody);
}

function buildCompactInputFallback(input: InputBlock[]): InputBlock[] {
  const docs = input.filter((b): b is DocumentBlock => b.type === 'document');
  const images = input.filter((b): b is ImageBlock => b.type === 'image');
  const texts = input.filter((b): b is TextBlock => b.type === 'text');
  const lastPrompt = texts[texts.length - 1];
  const compact: InputBlock[] = [];
  if (docs.length > 0) {
    compact.push(docs[0]);
  } else if (images.length > 0) {
    compact.push(images[0]);
  }
  if (lastPrompt) {
    compact.push(lastPrompt);
  }
  return compact;
}

type AttemptMode = 'schema' | 'json' | 'text';

const SANITY_CACHE_TTL_MS = 60_000;
let lastSanityCache: { key: string; ts: number; result: SanityCheckResult } | null = null;

/**
 * Multi-candidate 1-pass text-only sanity check (NO image / NO inlineData / NO responseSchema / NO responseMimeType).
 * Automatically falls back across valid candidates if primary returns 400/404,
 * caches the working `resolvedModel`, and reports status per candidate without leaking secrets.
 */
export async function runTextOnlySanityCheck(
  modelOverride?: string,
  options?: { bypassCache?: boolean },
): Promise<SanityCheckResult> {
  const modelConfig = resolveVisionModelConfig();
  const envAudit = getEnvAudit();
  const primary = modelOverride ? normalizeModelId(modelOverride) : modelConfig.primary;
  const candidateModels = [
    primary,
    ...modelConfig.candidates.filter((m) => m !== primary),
  ].filter(Boolean);
  const cacheKey = candidateModels.join('|');
  const hasApiKey = envAudit.hasApiKey;

  if (envAudit.hasKeyConflict || envAudit.hasCustomBaseUrl || envAudit.hasCustomApiVersion) {
    console.warn('[VisionExtractor][EnvAudit] Potensi konflik env terdeteksi:', envAudit);
  }

  if (envAudit.keyIsPlaceholder) {
    const result: SanityCheckResult = {
      ok: false,
      model: primary,
      resolvedModel: null,
      hasApiKey: false,
      status: 403,
      errName: 'ConfigError',
      errCode: 'API_KEY_INVALID',
      message:
        'GEMINI_API_KEY di server masih berupa placeholder ("MY_GEMINI_API_KEY"). Pilih atau perbarui API key di panel Settings > Secrets.',
      latencyMs: 0,
      diagnosis: 'api_key_placeholder',
      candidates: [],
      envAudit,
      checkedAt: new Date().toISOString(),
    };
    console.warn('[VisionExtractor][SanityCheck] API key placeholder terdeteksi:', {
      model: result.model,
      hasApiKey: false,
      keyIsPlaceholder: true,
      status: result.status,
      envAudit,
    });
    return result;
  }

  if (!hasApiKey) {
    const result: SanityCheckResult = {
      ok: false,
      model: primary,
      resolvedModel: null,
      hasApiKey: false,
      status: 503,
      errName: 'ConfigError',
      errCode: 'API_KEY_MISSING',
      message: 'GEMINI_API_KEY belum tersedia di environment server.',
      latencyMs: 0,
      diagnosis: 'api_key_missing',
      candidates: [],
      envAudit,
      checkedAt: new Date().toISOString(),
    };
    console.warn('[VisionExtractor][SanityCheck] Text-only gagal:', {
      model: result.model,
      hasApiKey: result.hasApiKey,
      status: result.status,
      envAudit,
    });
    return result;
  }

  const now = Date.now();
  if (
    !options?.bypassCache &&
    lastSanityCache &&
    lastSanityCache.key === cacheKey &&
    now - lastSanityCache.ts < SANITY_CACHE_TTL_MS
  ) {
    return lastSanityCache.result;
  }

  const ai = getGeminiClient();
  const candidates: SanityCandidateResult[] = [];
  const overallStart = Date.now();
  let lastErrMeta: ReturnType<typeof extractErrorMeta> | null = null;

  for (const candidate of candidateModels) {
    const t0 = Date.now();
    try {
      // Clean minimal text-only request: NO inlineData, NO image, NO response_format, NO schema
      const interaction = await ai.interactions.create({
        model: candidate,
        input: 'Reply with {"sanity_ok":true}',
        store: false,
      });
      const text = String((interaction as { output_text?: string }).output_text || '').trim();
      const entry: SanityCandidateResult = {
        model: candidate,
        ok: true,
        status: 200,
        latencyMs: Date.now() - t0,
        message: text ? 'OK' : 'OK (empty text)',
      };
      candidates.push(entry);
      recordResolvedModel(candidate, modelConfig.primary);

      const usedFallback = candidate !== primary;
      const result: SanityCheckResult = {
        ok: true,
        model: primary,
        resolvedModel: candidate,
        hasApiKey: true,
        status: 200,
        message: usedFallback
          ? `Model "${primary}" gagal, fallback otomatis berhasil memakai "${candidate}".`
          : `Sanity check teks-saja BERHASIL (${candidate}).`,
        latencyMs: Date.now() - overallStart,
        diagnosis: usedFallback ? 'fallback_ok' : 'ok',
        candidates,
        envAudit,
        checkedAt: new Date().toISOString(),
      };
      lastSanityCache = { key: cacheKey, ts: Date.now(), result };
      console.info('[VisionExtractor][SanityCheck] Text-only BERHASIL:', {
        primary,
        resolvedModel: candidate,
        usedFallback,
        hasApiKey: true,
        attemptMode: 'text',
        hasImage: false,
        status: 200,
        latencyMs: result.latencyMs,
        envAudit,
      });
      return result;
    } catch (err) {
      const meta = await extractErrorMetaAsync(err);
      lastErrMeta = meta;
      candidates.push({
        model: candidate,
        ok: false,
        status: meta.status,
        errorCode: meta.errCode,
        errName: meta.errName,
        latencyMs: Date.now() - t0,
        message: meta.message,
      });
      console.error('[VisionExtractor][SanityCheck] Kandidat gagal:', {
        model: candidate,
        hasApiKey: true,
        attemptMode: 'text',
        hasImage: false,
        errName: meta.errName,
        errCode: meta.errCode,
        status: meta.status,
        message: meta.message,
      });
      if (meta.isAuth) {
        break;
      }
    }
  }

  const finalStatus = lastErrMeta?.status ?? 502;
  const result: SanityCheckResult = {
    ok: false,
    model: primary,
    resolvedModel: null,
    hasApiKey: true,
    status: finalStatus,
    errName: lastErrMeta?.errName,
    errCode: lastErrMeta?.errCode,
    message: lastErrMeta?.message || 'Seluruh kandidat model gagal merespons.',
    latencyMs: Date.now() - overallStart,
    diagnosis:
      lastErrMeta && (lastErrMeta.isBadRequest || lastErrMeta.isAuth || lastErrMeta.isNotFound)
        ? 'api_config_error'
        : 'upstream_error',
    candidates,
    envAudit,
    checkedAt: new Date().toISOString(),
  };
  lastSanityCache = { key: cacheKey, ts: Date.now(), result };
  console.error('[VisionExtractor][SanityCheck] Seluruh kandidat GAGAL:', {
    model: result.model,
    hasApiKey: true,
    status: result.status,
    diagnosis: result.diagnosis,
    candidates: candidates.map((c) => ({ model: c.model, ok: c.ok, status: c.status, errorCode: c.errorCode })),
    envAudit,
  });
  return result;
}

async function runVisionJsonPass<T>(
  ai: GoogleGenAI,
  input: InputBlock[],
  schema: Record<string, unknown>,
  passLabel: string,
  options?: {
    preferSchema?: boolean;
    thinkingLevel?: 'low' | 'medium';
    compactInput?: InputBlock[];
    runSanityOn400?: boolean;
  },
): Promise<T> {
  const modelConfig = resolveVisionModelConfig();
  const hasApiKey = hasGeminiApiKey();
  const preferSchema = options?.preferSchema !== false;

  // Ordered candidate models start with cached `resolvedModel` if available so Pass B-D skip failing models.
  const orderedModels = modelConfig.candidates;
  const plan: Array<{
    mode: AttemptMode;
    model: string;
    useCompact: boolean;
    thinkingLevel?: 'low' | 'medium';
  }> = [];

  orderedModels.forEach((modelName, idx) => {
    if (idx === 0) {
      if (preferSchema) {
        plan.push(
          { mode: 'schema', model: modelName, useCompact: false, thinkingLevel: options?.thinkingLevel ?? 'medium' },
          { mode: 'json', model: modelName, useCompact: true },
          { mode: 'text', model: modelName, useCompact: true },
        );
      } else {
        plan.push(
          { mode: 'json', model: modelName, useCompact: false },
          { mode: 'text', model: modelName, useCompact: true },
        );
      }
    } else {
      // Fallback candidate models run cleanly without schema/thinking_level first
      plan.push(
        { mode: 'json', model: modelName, useCompact: true },
        { mode: 'text', model: modelName, useCompact: true },
      );
    }
  });

  let lastMeta: ReturnType<typeof extractErrorMeta> = {
    status: 502,
    code: 'VISION_EXTRACTION_FAILED',
    errName: 'Error',
    errCode: 'VISION_EXTRACTION_FAILED',
    message: `${passLabel} gagal.`,
    isAuth: false,
    isBadRequest: false,
    isNotFound: false,
    isQuota: false,
    isServer: false,
  };

  for (let i = 0; i < plan.length; i++) {
    const attempt = i + 1;
    const step = plan[i];
    const activeInput = step.useCompact
      ? options?.compactInput || buildCompactInputFallback(input)
      : input;
    const payloadInfo = summarizeInputPayload(activeInput);

    try {
      // Construct a brand-new payload object on every attempt to guarantee zero config bleed:
      const requestBody: Record<string, unknown> = {
        model: step.model,
        system_instruction: SYSTEM_INSTRUCTION,
        input: activeInput,
        store: false,
      };

      if (step.mode === 'schema') {
        if (step.thinkingLevel) {
          requestBody.generation_config = { thinking_level: step.thinkingLevel };
        }
        requestBody.response_format = {
          type: 'text',
          mime_type: 'application/json',
          schema,
        };
      } else if (step.mode === 'json') {
        // Explicit clean JSON mode: NO schema, NO responseSchema, NO generation_config
        requestBody.response_format = {
          type: 'text',
          mime_type: 'application/json',
        };
      }
      // When step.mode === 'text': omit response_format, responseSchema, responseMimeType, and generation_config completely.

      const interaction = await ai.interactions.create(
        requestBody as unknown as Parameters<typeof ai.interactions.create>[0],
      );
      const parsed = parseJsonResponse<T>((interaction as { output_text?: string }).output_text);
      // Cache the working model briefly so Pass B-D immediately reuse it without repeating 400s!
      recordResolvedModel(step.model, modelConfig.primary);
      if (step.model !== modelConfig.primary) {
        console.info('[VisionExtractor] Fallback model berhasil & di-cache:', {
          pass: passLabel,
          primaryModel: modelConfig.primary,
          resolvedModel: step.model,
          attemptMode: step.mode,
        });
      }
      return parsed;
    } catch (err) {
      lastMeta = await extractErrorMetaAsync(err);
      console.error('[VisionExtractor] Pass gagal:', {
        pass: passLabel,
        attempt,
        model: step.model,
        modelSource: modelConfig.source,
        cachedResolvedModel: modelConfig.cachedResolvedModel,
        hasApiKey,
        attemptMode: step.mode,
        hasSchema: step.mode === 'schema',
        hasResponseMimeType: step.mode === 'schema' || step.mode === 'json',
        hasImage: payloadInfo.imageCount > 0 || payloadInfo.documentCount > 0,
        mimeType: payloadInfo.mimeType,
        base64Length: payloadInfo.base64Length,
        imageCount: payloadInfo.imageCount,
        documentCount: payloadInfo.documentCount,
        totalImageKB: payloadInfo.totalImageKB,
        errName: lastMeta.errName,
        errCode: lastMeta.errCode,
        status: lastMeta.status,
        message: lastMeta.message,
      });

      if (lastMeta.isAuth) {
        break;
      }

      const hasMoreSteps = i < plan.length - 1;
      const canFallback =
        hasMoreSteps &&
        (lastMeta.isBadRequest || lastMeta.isNotFound || lastMeta.isQuota || lastMeta.isServer);
      if (!canFallback) break;

      await new Promise((r) => setTimeout(r, lastMeta.isQuota ? 1000 : 300));
    }
  }

  // On Pass A persistent 400 (including all fallback candidates), isolate via multi-candidate text-only check
  let sanityCheck: SanityCheckResult | undefined;
  if (options?.runSanityOn400 && (lastMeta.isBadRequest || lastMeta.isNotFound)) {
    sanityCheck = await runTextOnlySanityCheck(modelConfig.primary);
    console.warn('[VisionExtractor] Hasil isolasi 400:', {
      pass: passLabel,
      model: modelConfig.primary,
      resolvedModel: sanityCheck.resolvedModel,
      hasApiKey,
      textOnlyOk: sanityCheck.ok,
      textOnlyStatus: sanityCheck.status,
      diagnosis: sanityCheck.ok
        ? 'MULTIMODAL_PAYLOAD_ISSUE (teks-saja sukses, cek crop/format gambar atau ukuran payload)'
        : 'API_KEY_PROJECT_ENDPOINT_OR_MODEL_ISSUE (semua kandidat teks-saja gagal)',
    });
  }

  let concise: string;
  let retryable = !lastMeta.isAuth;
  let finalCode = lastMeta.code;

  if (sanityCheck && !sanityCheck.ok && lastMeta.isBadRequest) {
    finalCode = 'API_CONFIG_400';
    retryable = false;
    const testedList = sanityCheck.candidates.map((c) => `${c.model}:${c.status}`).join(', ');
    concise = `${passLabel} ${lastMeta.status}: semua kandidat teks-saja gagal (${testedList}) — cek API key/project/endpoint/model (${sanityCheck.message})`;
  } else if (sanityCheck && sanityCheck.ok && lastMeta.isBadRequest) {
    const okModel = sanityCheck.resolvedModel || modelConfig.primary;
    concise = `${passLabel} ${lastMeta.status}: teks-saja OK (${okModel}), masalah pada payload/crop gambar (${lastMeta.message})`;
  } else if (lastMeta.isBadRequest) {
    concise = `${passLabel} ${lastMeta.status}: cek model/schema di log server (${lastMeta.message})`;
  } else {
    concise = `${passLabel} gagal (${lastMeta.status}): ${lastMeta.message}`;
  }

  throw new VisionPassError(concise, {
    statusCode: lastMeta.status,
    code: finalCode,
    retryable,
    sanityCheck,
  });
}

function collectPageImages(
  pages: IncomingHarnessPage[],
  mode: 'title' | 'tables',
): { blocks: InputBlock[]; imageCount: number; totalBytes: number } {
  const blocks: InputBlock[] = [];
  let imageCount = 0;
  let totalBytes = 0;

  const pushImage = (label: string, rawUrl: string | undefined): boolean => {
    const img = validateAndNormalizeImage(rawUrl, label);
    if (!img) return false;
    if (totalBytes + img.byteLength > MAX_PASS_TOTAL_BYTES) {
      console.warn('[VisionExtractor] Batas total payload pass tercapai, lewati tile:', label);
      return false;
    }
    blocks.push({ type: 'text', text: `--- ${label} ---` });
    blocks.push({ type: 'image', mime_type: img.mime_type, data: img.data });
    imageCount += 1;
    totalBytes += img.byteLength;
    return true;
  };

  for (const page of pages) {
    pushImage(`PAGE ${page.pageNumber} (Full High-Res Image)`, page.dataUrl);

    if (mode === 'title' && page.tiles?.titleBlock) {
      pushImage(`PAGE ${page.pageNumber} (Zoomed Title Block Crop)`, page.tiles.titleBlock);
    }

    if (mode === 'tables' && page.tiles) {
      const tileEntries: Array<[string, string | undefined]> = [
        ['Top-Left Quadrant Crop', page.tiles.topLeft],
        ['Top-Right Quadrant Crop', page.tiles.topRight],
        ['Bottom-Left Quadrant Crop', page.tiles.bottomLeft],
        ['Bottom-Right Quadrant Crop', page.tiles.bottomRight],
      ];
      for (const [label, url] of tileEntries) {
        if (!url) continue;
        pushImage(`PAGE ${page.pageNumber} (${label})`, url);
      }
    }

    if (page.text && page.text.trim().length > 0) {
      blocks.push({
        type: 'text',
        text: `[PDF Embedded Text Layer - Page ${page.pageNumber}]:\n${page.text.slice(0, 10000)}`,
      });
    }
  }

  return { blocks, imageCount, totalBytes };
}

const PASS_A_SCHEMA = {
  type: 'object',
  properties: {
    drawing_no: { type: 'string' },
    assy_no: { type: 'string' },
    rev_no: { type: 'string' },
    total_wire: { type: 'integer' },
    notes: { type: 'array', items: { type: 'string' } },
  },
  required: ['drawing_no', 'assy_no', 'rev_no', 'total_wire', 'notes'],
};

const PASS_B_SCHEMA = {
  type: 'object',
  properties: {
    wires: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          no: { type: 'string' },
          color_type_size: { type: 'string' },
          twist: { type: 'string' },
          from_con: { type: 'string' },
          from_terminal: { type: 'string' },
          from_plating: { type: 'string' },
          from_seal: { type: 'string' },
          to_con: { type: 'string' },
          to_terminal: { type: 'string' },
          to_plating: { type: 'string' },
          to_seal: { type: 'string' },
          raw_text: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'needs_review'] },
          source_page: { type: 'integer' },
        },
        required: [
          'no',
          'color_type_size',
          'from_con',
          'to_con',
          'confidence',
          'source_page',
        ],
      },
    },
  },
  required: ['wires'],
};

const PASS_C_SCHEMA = {
  type: 'object',
  properties: {
    connectors: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          con_name: { type: 'string' },
          manufacturer: { type: 'string' },
          housing_part_no: { type: 'string' },
          terminal_part_no: { type: 'string' },
          wire_size: { type: 'string' },
          harness_seal: { type: 'string' },
          retainer_lock_plate: { type: 'string' },
          sealing_plug: { type: 'string' },
          other: { type: 'string' },
          qty: { type: 'integer' },
          raw_text: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'needs_review'] },
          source_page: { type: 'integer' },
        },
        required: ['con_name', 'housing_part_no', 'qty', 'confidence', 'source_page'],
      },
    },
    topology: {
      type: 'object',
      properties: {
        trunk_segments: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              label: { type: 'string' },
              length_mm: { type: 'number' },
              color_hint: { type: 'string' },
            },
            required: ['id', 'label', 'length_mm'],
          },
        },
        branches: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              from_node_id: { type: 'string' },
              to_node_id: { type: 'string' },
              length_mm: { type: 'number' },
              angle_deg: { type: 'number' },
              connector_code: { type: 'string' },
              color_hint: { type: 'string' },
            },
            required: ['id', 'from_node_id', 'length_mm', 'angle_deg', 'connector_code'],
          },
        },
        taping_markers: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              target_id: { type: 'string' },
              offset_mm: { type: 'number' },
              category: {
                type: 'string',
                enum: ['taping', 'corrugated_tube', 'clip', 'tag'],
              },
              label: { type: 'string' },
            },
            required: ['id', 'target_id', 'offset_mm', 'category'],
          },
        },
        connectors_pos: {
          type: 'array',
          items: {
            type: 'object',
            properties: {
              code: { type: 'string' },
              label: { type: 'string' },
              side: {
                type: 'string',
                enum: ['left', 'right', 'top', 'bottom', 'center'],
              },
            },
            required: ['code', 'label', 'side'],
          },
        },
      },
      required: ['trunk_segments', 'branches', 'taping_markers', 'connectors_pos'],
    },
  },
  required: ['connectors', 'topology'],
};

const PASS_D_SCHEMA = {
  type: 'object',
  properties: {
    materials: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          category: {
            type: 'string',
            enum: ['taping', 'corrugated_tube', 'tag', 'cap', 'seal', 'clip', 'other'],
          },
          name: { type: 'string' },
          part_no: { type: 'string' },
          color: { type: 'string' },
          angle: { type: 'string' },
          count: { type: 'integer' },
          raw_text: { type: 'string' },
          confidence: { type: 'string', enum: ['high', 'medium', 'needs_review'] },
          source_page: { type: 'integer' },
        },
        required: ['category', 'name', 'part_no', 'count', 'confidence', 'source_page'],
      },
    },
    other_codes: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          code: { type: 'string' },
          category: {
            type: 'string',
            enum: [
              'supplier_part',
              'wire_color_spec',
              'material_tube',
              'remark_note',
              'tag_stamp',
              'reference_no',
              'japanese_label',
              'other',
            ],
          },
          label: { type: 'string' },
          raw_text: { type: 'string' },
          translation_en: { type: 'string' },
          source_page: { type: 'integer' },
          confidence: { type: 'string', enum: ['high', 'medium', 'needs_review'] },
        },
        required: ['code', 'category', 'label', 'raw_text', 'source_page', 'confidence'],
      },
    },
  },
  required: ['materials', 'other_codes'],
};

/**
 * Execute 4-pass bilingual (EN + JA/Kanji/Katakana) Gemini Vision extraction
 * across all rendered high-res PDF pages and overlapping quadrant crops.
 */
export async function extractHarnessWithGeminiVision(params: {
  docId: string;
  fileName: string;
  pageCount: number;
  pages: IncomingHarnessPage[];
  pdfBase64?: string;
}): Promise<ExtractedHarnessPayload> {
  const { docId, fileName, pageCount, pages, pdfBase64 } = params;
  const ai = getGeminiClient();

  const validPdfDoc = validatePdfBase64(pdfBase64);

  if (pages.length === 0 && !validPdfDoc) {
    throw new VisionPassError(
      'Tidak ada halaman gambar maupun PDF valid yang dikirim untuk analisis Vision OCR.',
      { statusCode: 400, code: 'EMPTY_OR_INVALID_IMAGE', retryable: false },
    );
  }

  const completedPasses: string[] = [];
  const passErrors: string[] = [];
  let firstPassError: VisionPassError | null = null;
  const recordPassError = (err: unknown, fallback: string) => {
    if (err instanceof VisionPassError) {
      if (!firstPassError) firstPassError = err;
      passErrors.push(err.message);
    } else if (err instanceof Error) {
      passErrors.push(redactSecrets(err.message));
    } else {
      passErrors.push(fallback);
    }
  };

  // --- PASS A: ISOLATED SINGLE IMAGE (Title Block crop ONLY, <=1280px, raw base64, no strict schema) ---
  const firstPage = pages[0];
  const passASingleImage =
    validateAndNormalizeImage(firstPage?.tiles?.titleBlock, 'PAGE 1 Title Block Crop') ||
    validateAndNormalizeImage(firstPage?.dataUrl, 'PAGE 1 Full Image Fallback');

  const useNativePdfFallback = !passASingleImage && Boolean(validPdfDoc);

  // Guard: stop immediately only if NO valid image, NO embedded text, AND NO valid native PDF
  const anyText = pages.some((p) => Boolean(p.text && p.text.trim().length > 0));
  if (!passASingleImage && !anyText && !validPdfDoc) {
    throw new VisionPassError(
      'Tidak ada gambar PNG/JPEG valid atau dokumen PDF terbaca. Pastikan file valid lalu coba lagi.',
      { statusCode: 400, code: 'EMPTY_OR_INVALID_IMAGE', retryable: false },
    );
  }

  let metaRes: {
    drawing_no?: string;
    assy_no?: string;
    rev_no?: string;
    total_wire?: number;
    notes?: string[];
  } = {};

  const passAPrompt: TextBlock = {
    type: 'text',
    text: `Read the title block from "${fileName}" (EN + Japanese Kanji/Katakana). Return ONLY valid JSON:
{"drawing_no":"","assy_no":"","rev_no":"","total_wire":0,"notes":[]}
Extract drawing_no (図番/DWG NO), assy_no (ASSY NO/品番), rev_no (REV/改訂), total_wire (integer or 0), notes (short array of remarks). Leave empty string "" if unreadable.`,
  };

  const passABlocks: InputBlock[] = passASingleImage
    ? [
        { type: 'image', mime_type: passASingleImage.mime_type, data: passASingleImage.data },
        passAPrompt,
      ]
    : useNativePdfFallback && validPdfDoc
      ? [
          { type: 'document', mime_type: 'application/pdf', data: validPdfDoc.data },
          passAPrompt,
        ]
      : [
          {
            type: 'text',
            text: `Embedded PDF text layer:\n${(firstPage?.text || '').slice(0, 6000)}`,
          },
          passAPrompt,
        ];

  try {
    metaRes = await runVisionJsonPass(
      ai,
      passABlocks,
      PASS_A_SCHEMA,
      useNativePdfFallback ? 'Pass A (Title Block · PDF)' : 'Pass A (Title Block)',
      { preferSchema: false, runSanityOn400: true },
    );
    completedPasses.push(
      useNativePdfFallback
        ? 'Pass A: Title Block & Metadata (PDF Native)'
        : 'Pass A: Title Block & Metadata',
    );
  } catch (err) {
    recordPassError(err, 'Pass A gagal.');
  }

  // Run Pass B, Pass C, Pass D across pages (per-page tiled crops OR single native PDF fallback!)
  const allWires: ExtractedHarnessPayload['wires'] = [];
  const allConnectors: ExtractedHarnessPayload['connectors'] = [];
  const allMaterials: ExtractedHarnessPayload['materials'] = [];
  const allOtherCodes: ExtractedHarnessPayload['other_codes'] = [];
  const topoTrunks: ExtractedHarnessPayload['topology']['trunk_segments'] = [];
  const topoBranches: ExtractedHarnessPayload['topology']['branches'] = [];
  const topoMarkers: ExtractedHarnessPayload['topology']['taping_markers'] = [];
  const topoConnsPos: ExtractedHarnessPayload['topology']['connectors_pos'] = [];

  let passBOk = false;
  let passCOk = false;
  let passDOk = false;

  const pageLoopList: Array<{ pageNumber: number; blocks: InputBlock[] }> = [];
  if (useNativePdfFallback && validPdfDoc) {
    pageLoopList.push({
      pageNumber: 1,
      blocks: [{ type: 'document', mime_type: 'application/pdf', data: validPdfDoc.data }],
    });
  } else {
    for (const page of pages) {
      const pageCollected = collectPageImages([page], 'tables');
      if (pageCollected.imageCount === 0 && !(page.text && page.text.trim().length > 0)) {
        if (validPdfDoc) {
          pageLoopList.push({
            pageNumber: page.pageNumber,
            blocks: [{ type: 'document', mime_type: 'application/pdf', data: validPdfDoc.data }],
          });
          continue;
        }
        recordPassError(
          new VisionPassError(
            `Halaman ${page.pageNumber} tidak memiliki gambar valid atau kosong.`,
            { statusCode: 400, code: 'EMPTY_OR_INVALID_IMAGE', retryable: false },
          ),
          `Halaman ${page.pageNumber} dilewati.`,
        );
        continue;
      }
      pageLoopList.push({ pageNumber: page.pageNumber, blocks: pageCollected.blocks });
    }
  }

  for (const page of pageLoopList) {
    const pageBlocks = page.blocks;

    const [wireSettled, connSettled, matSettled] = await Promise.allSettled([
      // PASS B: From-To Wire List (ALL rows, verbatim EN + JA)
      runVisionJsonPass<{ wires?: Array<Record<string, unknown>> }>(
        ai,
        [
          ...pageBlocks,
          {
            type: 'text',
            text: `PASS B — Page ${page.pageNumber}: Extract EVERY SINGLE ROW of the From-To Wire List / Circuit Table (配線表 / 回路表 / Wire List).
Do NOT skip or summarize rows! Capture both English and Japanese (Kanji/Katakana) text verbatim in raw_text.
Fields per wire: no, color_type_size (e.g. AVSS 0.5f B/W, 赤, 白黒), twist, from_con, from_terminal, from_plating, from_seal, to_con, to_terminal, to_plating, to_seal, raw_text, confidence, source_page (${page.pageNumber}).
Use the zoomed quadrant crops to read micro text accurately. Return empty wires[] ONLY if this page truly contains no wire list.`,
          },
        ],
        PASS_B_SCHEMA,
        `Pass B (Wire List hal ${page.pageNumber})`,
      ),

      // PASS C: Connector & Part No + 3D Topology
      runVisionJsonPass<{
        connectors?: Array<Record<string, unknown>>;
        topology?: Record<string, unknown>;
      }>(
        ai,
        [
          ...pageBlocks,
          {
            type: 'text',
            text: `PASS C — Page ${page.pageNumber}: Extract EVERY Connector & Part Number table row (コネクタ表 / 部品表 / Housing, Terminal, Plating, Seal, Retainer/Lock Plate, Sealing Plug, Qty) AND the harness routing topology.
Keep original connector codes EXACTLY as printed (e.g. real codes, OEM/Yazaki/Sumitomo/JST/TE numbers, Kanji labels in raw_text). NEVER invent CN-01..CN-04 unless literally printed.
For topology: extract trunk_segments (main backbone bundles in mm), branches (offshoots linking trunk node to real connector_code, with estimated length_mm and angle_deg from the drawing), taping_markers (taping/corrugated_tube/clip/tag offsets in mm), and connectors_pos (side: left/right/top/bottom/center).
If this page has no connector table, return connectors: [].`,
          },
        ],
        PASS_C_SCHEMA,
        `Pass C (Connector & Topology hal ${page.pageNumber})`,
      ),

      // PASS D: Taping, Corrugated Tube, Tag, Cap, Clip + AI Code & Spec Extractor (other_codes)
      runVisionJsonPass<{
        materials?: Array<Record<string, unknown>>;
        other_codes?: Array<Record<string, unknown>>;
      }>(
        ai,
        [
          ...pageBlocks,
          {
            type: 'text',
            text: `PASS D — Page ${page.pageNumber}: Extract TWO complete lists (preserve ALL English + Japanese Kanji/Katakana verbatim):
1. materials[]: ALL Taping (テープ), Corrugated Tube / COT (コルゲートチューブ), Tag (タグ/銘板), Cap/Boot (キャップ/ブーツ), Seal/Grommet (シール/グロメット), Clip/Clamp (クリップ/クランプ), and other BOM materials with part_no, color, angle/pitch (e.g. Half-lap / ハーフラップ / 全巻), count, raw_text, confidence, source_page (${page.pageNumber}).
2. other_codes[] (AI Code & Spec Extractor): Capture EVERY remaining code/annotation NOT already in the main wire/connector tables, including:
   - supplier_part (OEM/vendor part numbers, Sumitomo/Yazaki/JST/TE/Molex/Ket codes)
   - wire_color_spec (color legends, AVSS/AVS/FLRY/TXL/twist specs, 配線色説明)
   - material_tube (tube specs like COT-FR, VO, PVC, VO tube, heat-shrink, braid codes)
   - remark_note (engineering notes, 注記, cautions, tolerances, inspection notes)
   - tag_stamp (approval stamps, dates, checker names, revision stamps, 承認/検図/製図)
   - reference_no (related drawing numbers, standards, ISO/JIS/JASO refs, reference specs)
   - japanese_label (any important Japanese Kanji/Katakana callout with English translation in translation_en)
   - other
Extract EVERY legible item — do NOT truncate.`,
          },
        ],
        PASS_D_SCHEMA,
        `Pass D (Materials & Kode AI hal ${page.pageNumber})`,
      ),
    ]);

    if (wireSettled.status === 'fulfilled') {
      passBOk = true;
      const rows = Array.isArray(wireSettled.value.wires) ? wireSettled.value.wires : [];
      rows.forEach((w) => {
        allWires.push({
          id: `w_${allWires.length + 1}`,
          no: safeStr(w.no, 32, String(allWires.length + 1)),
          color_type_size: safeStr(w.color_type_size, 80, 'needs_review'),
          twist: safeStr(w.twist, 32, '-'),
          from_con: safeStr(w.from_con, 48, 'needs_review'),
          from_terminal: safeStr(w.from_terminal, 60, '-'),
          from_plating: safeStr(w.from_plating, 40, '-'),
          from_seal: safeStr(w.from_seal, 48, '-'),
          to_con: safeStr(w.to_con, 48, 'needs_review'),
          to_terminal: safeStr(w.to_terminal, 60, '-'),
          to_plating: safeStr(w.to_plating, 40, '-'),
          to_seal: safeStr(w.to_seal, 48, '-'),
          raw_text: safeStr(w.raw_text, 240, ''),
          confidence: safeConfidence(w.confidence),
          source_page: Math.round(safeNum(w.source_page, 1, pageCount, page.pageNumber)),
        });
      });
    } else {
      recordPassError(wireSettled.reason, `Pass B hal ${page.pageNumber} gagal.`);
    }

    if (connSettled.status === 'fulfilled') {
      passCOk = true;
      const rows = Array.isArray(connSettled.value.connectors) ? connSettled.value.connectors : [];
      rows.forEach((c) => {
        const conName = safeStr(c.con_name, 60, '');
        if (!conName) return;
        allConnectors.push({
          id: `c_${allConnectors.length + 1}`,
          con_name: conName,
          manufacturer: safeStr(c.manufacturer, 60, '-'),
          housing_part_no: safeStr(c.housing_part_no, 80, 'needs_review'),
          terminal_part_no: safeStr(c.terminal_part_no, 80, '-'),
          wire_size: safeStr(c.wire_size, 48, '-'),
          harness_seal: safeStr(c.harness_seal, 60, '-'),
          retainer_lock_plate: safeStr(c.retainer_lock_plate, 60, '-'),
          sealing_plug: safeStr(c.sealing_plug, 60, '-'),
          other: safeStr(c.other, 120, '-'),
          qty: Math.round(safeNum(c.qty, 1, 9999, 1)),
          raw_text: safeStr(c.raw_text, 240, ''),
          confidence: safeConfidence(c.confidence),
          source_page: Math.round(safeNum(c.source_page, 1, pageCount, page.pageNumber)),
        });
      });

      const topo = (connSettled.value.topology ?? {}) as Record<string, unknown>;
      if (Array.isArray(topo.trunk_segments)) {
        let cursor = topoTrunks.reduce((s, t) => Math.max(s, t.to_x_mm), 0);
        topo.trunk_segments.forEach((t) => {
          const seg = (t ?? {}) as Record<string, unknown>;
          const id = safeStr(seg.id, 32, `T${topoTrunks.length + 1}`);
          if (topoTrunks.some((existing) => existing.id === id)) return;
          const len = safeNum(seg.length_mm, 40, 8000, 320);
          const fromX = cursor;
          const toX = cursor + len;
          cursor = toX;
          topoTrunks.push({
            id,
            label: safeStr(seg.label, 80, `Trunk ${id}`),
            length_mm: len,
            color_hint: safeStr(seg.color_hint, 32) || undefined,
            from_x_mm: fromX,
            to_x_mm: toX,
          });
        });
      }
      if (Array.isArray(topo.branches)) {
        topo.branches.forEach((b) => {
          const br = (b ?? {}) as Record<string, unknown>;
          const code = safeStr(br.connector_code, 48, '');
          if (!code) return;
          const id = safeStr(br.id, 32, `B${topoBranches.length + 1}`);
          if (topoBranches.some((existing) => existing.connector_code === code && existing.id === id)) return;
          topoBranches.push({
            id,
            from_node_id: safeStr(br.from_node_id, 32, topoTrunks[0]?.id || 'T1'),
            to_node_id: safeStr(br.to_node_id, 48, code),
            length_mm: safeNum(br.length_mm, 40, 5000, 200),
            angle_deg: safeNum(br.angle_deg, -175, 175, 45),
            connector_code: code,
            color_hint: safeStr(br.color_hint, 32) || undefined,
          });
        });
      }
      if (Array.isArray(topo.taping_markers)) {
        topo.taping_markers.forEach((tm) => {
          const m = (tm ?? {}) as Record<string, unknown>;
          const catRaw = safeStr(m.category, 24, 'taping').toLowerCase();
          const category = ['taping', 'corrugated_tube', 'clip', 'tag'].includes(catRaw)
            ? (catRaw as 'taping' | 'corrugated_tube' | 'clip' | 'tag')
            : 'taping';
          topoMarkers.push({
            id: safeStr(m.id, 32, `tm_${topoMarkers.length + 1}`),
            target_id: safeStr(m.target_id, 32, topoBranches[0]?.id || topoTrunks[0]?.id || 'T1'),
            offset_mm: safeNum(m.offset_mm, 10, 5000, 80),
            category,
            label: safeStr(m.label, 60) || undefined,
          });
        });
      }
      if (Array.isArray(topo.connectors_pos)) {
        topo.connectors_pos.forEach((cp) => {
          const c = (cp ?? {}) as Record<string, unknown>;
          const code = safeStr(c.code, 48, '');
          if (!code || topoConnsPos.some((existing) => existing.code === code)) return;
          const sideRaw = safeStr(c.side, 16, 'top').toLowerCase();
          const side = ['left', 'right', 'top', 'bottom', 'center'].includes(sideRaw)
            ? (sideRaw as 'left' | 'right' | 'top' | 'bottom' | 'center')
            : 'top';
          topoConnsPos.push({
            code,
            label: safeStr(c.label, 80, code),
            side,
            x_mm: 0,
            y_mm: 0,
            z_mm: 0,
          });
        });
      }
    } else {
      recordPassError(connSettled.reason, `Pass C hal ${page.pageNumber} gagal.`);
    }

    if (matSettled.status === 'fulfilled') {
      passDOk = true;
      const mats = Array.isArray(matSettled.value.materials) ? matSettled.value.materials : [];
      const allowedMatCats = new Set([
        'taping',
        'corrugated_tube',
        'tag',
        'cap',
        'seal',
        'clip',
        'other',
      ]);
      mats.forEach((m) => {
        const name = safeStr(m.name, 120, '');
        if (!name) return;
        const catRaw = safeStr(m.category, 32, 'other').toLowerCase();
        allMaterials.push({
          id: `m_${allMaterials.length + 1}`,
          category: (allowedMatCats.has(catRaw) ? catRaw : 'other') as ExtractedHarnessPayload['materials'][number]['category'],
          name,
          part_no: safeStr(m.part_no, 80, 'needs_review'),
          color: safeStr(m.color, 40, '-'),
          angle: safeStr(m.angle, 48, '-'),
          count: Math.round(safeNum(m.count, 1, 9999, 1)),
          raw_text: safeStr(m.raw_text, 240, ''),
          confidence: safeConfidence(m.confidence),
          source_page: Math.round(safeNum(m.source_page, 1, pageCount, page.pageNumber)),
        });
      });

      const codes = Array.isArray(matSettled.value.other_codes) ? matSettled.value.other_codes : [];
      const allowedOtherCats = new Set([
        'supplier_part',
        'wire_color_spec',
        'material_tube',
        'remark_note',
        'tag_stamp',
        'reference_no',
        'japanese_label',
        'other',
      ]);
      codes.forEach((o) => {
        const codeStr = safeStr(o.code, 100, '');
        const rawStr = safeStr(o.raw_text, 320, '');
        if (!codeStr && !rawStr) return;
        const catRaw = safeStr(o.category, 32, 'other').toLowerCase();
        allOtherCodes.push({
          id: `oc_${allOtherCodes.length + 1}`,
          code: codeStr || rawStr.slice(0, 40),
          category: (allowedOtherCats.has(catRaw) ? catRaw : 'other') as ExtractedHarnessPayload['other_codes'][number]['category'],
          label: safeStr(o.label, 120, codeStr || 'Kode / Catatan'),
          raw_text: rawStr || codeStr,
          translation_en: safeStr(o.translation_en, 240, ''),
          source_page: Math.round(safeNum(o.source_page, 1, pageCount, page.pageNumber)),
          confidence: safeConfidence(o.confidence),
        });
      });
    } else {
      recordPassError(matSettled.reason, `Pass D hal ${page.pageNumber} gagal.`);
    }
  }

  if (passBOk) completedPasses.push('Pass B: From-To Wire List');
  if (passCOk) completedPasses.push('Pass C: Connector & Topology');
  if (passDOk) completedPasses.push('Pass D: Materials & Kode AI');

  // If every single pass failed, throw loudly with structured status so UI shows real Error / Retry (NEVER fake dummy rows!)
  if (completedPasses.length === 0) {
    if (firstPassError) {
      throw firstPassError;
    }
    throw new VisionPassError(
      passErrors[0] || 'Seluruh pass ekstraksi Gemini Vision gagal. Silakan coba lagi.',
      { statusCode: 502, code: 'VISION_EXTRACTION_FAILED', retryable: true },
    );
  }

  // Deduplicate exact repeated wire/connector/other_code rows across multi-page/tile reads
  const dedupeBy = <T,>(items: T[], keyFn: (item: T) => string): T[] => {
    const seen = new Set<string>();
    const out: T[] = [];
    for (const item of items) {
      const k = keyFn(item);
      if (seen.has(k)) continue;
      seen.add(k);
      out.push(item);
    }
    return out;
  };

  const wires = dedupeBy(allWires, (w) =>
    `${w.source_page}|${w.no}|${w.from_con}|${w.to_con}|${w.color_type_size}`.toLowerCase(),
  ).map((w, i) => ({ ...w, id: `w_${i + 1}` }));

  const connectors = dedupeBy(allConnectors, (c) =>
    `${c.con_name}|${c.housing_part_no}|${c.terminal_part_no}`.toLowerCase(),
  ).map((c, i) => ({ ...c, id: `c_${i + 1}` }));

  const materials = dedupeBy(allMaterials, (m) =>
    `${m.category}|${m.part_no}|${m.name}`.toLowerCase(),
  ).map((m, i) => ({ ...m, id: `m_${i + 1}` }));

  const other_codes = dedupeBy(allOtherCodes, (o) =>
    `${o.category}|${o.code}|${o.raw_text}`.toLowerCase(),
  ).map((o, i) => ({ ...o, id: `oc_${i + 1}` }));

  // Build deterministic minimal topology ONLY from real extracted connector codes if topology returned empty
  const realConCodes = connectors.map((c) => c.con_name).filter(Boolean);
  if (topoTrunks.length === 0 && (realConCodes.length > 0 || wires.length > 0)) {
    topoTrunks.push({
      id: 'T1',
      label: 'Trunk Utama (Terdeteksi)',
      length_mm: 520,
      color_hint: '#1E293B',
      from_x_mm: 0,
      to_x_mm: 520,
    });
  }
  if (topoBranches.length === 0 && realConCodes.length > 0) {
    realConCodes.forEach((code, idx) => {
      topoBranches.push({
        id: `B${idx + 1}`,
        from_node_id: topoTrunks[0]?.id || 'T1',
        to_node_id: code,
        length_mm: 180 + (idx % 3) * 35,
        angle_deg: idx % 2 === 0 ? 48 : -48,
        connector_code: code,
      });
    });
  }
  if (topoConnsPos.length === 0 && realConCodes.length > 0) {
    realConCodes.forEach((code, idx) => {
      topoConnsPos.push({
        code,
        label: code,
        side: idx === 0 ? 'left' : idx === realConCodes.length - 1 ? 'right' : idx % 2 === 0 ? 'top' : 'bottom',
        x_mm: 0,
        y_mm: 0,
        z_mm: 0,
      });
    });
  }

  const baseName = fileName.replace(/\.[^.]+$/, '');
  const drawingNo = safeStr(metaRes.drawing_no, 60, '') || baseName.toUpperCase().slice(0, 40);
  const assyNo = safeStr(metaRes.assy_no, 60, '');
  const revNo = safeStr(metaRes.rev_no, 24, '') || 'R0';
  const notes = Array.isArray(metaRes.notes)
    ? metaRes.notes.map((nt) => safeStr(nt, 300)).filter(Boolean)
    : [];

  return {
    summary: {
      doc_id: docId,
      drawing_no: drawingNo,
      assy_no: assyNo,
      rev_no: revNo,
      source_file_name: fileName,
      page_count: pageCount,
      total_wire: wires.length || Math.round(safeNum(metaRes.total_wire, 0, 5000, 0)),
      notes,
      extraction_mode: 'gemini_vision',
      extraction_passes: completedPasses,
      extraction_warning:
        passErrors.length > 0
          ? `Sebagian pass mengalami kendala: ${passErrors.join(' | ')}`
          : undefined,
      updated_at: new Date().toISOString(),
    },
    wires,
    connectors,
    materials,
    other_codes,
    topology: {
      units: 'mm',
      trunk_segments: topoTrunks,
      branches: topoBranches,
      taping_markers: topoMarkers,
      connectors_pos: topoConnsPos,
    },
  };
}
