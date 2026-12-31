import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { ChevronDown, ChevronUp, Pause, Play } from 'lucide-react';
import { Viewport3D, type Viewport3DHandle } from './components/Viewport3D';
import { ViewportStatusOverlay } from './components/ViewportStatusOverlay';
import { DockDrawingTab, type PdfThumbnailItem } from './components/DockDrawingTab';
import { DockViewTab } from './components/DockViewTab';
import { DockAnimationTab } from './components/DockAnimationTab';
import { DockBomTab } from './components/DockBomTab';
import { DockExportTab } from './components/DockExportTab';
import {
  createSampleHarnessDrawingDataUrl,
  createSampleRasterDataUrl,
  SAMPLE_DRAWINGS,
  type SampleDrawing,
} from './data/sampleDrawings';
import {
  DEFAULT_ANIMATION_CONFIG,
  DEFAULT_VIEWPORT_SETTINGS,
  formatTimecode,
  type AnimationConfig,
  type CameraKeyframe,
  type ViewportSettings,
} from './engine/animationTypes';
import { triggerBlobDownload } from './engine/exportService';
import {
  exportBreakdownCsv,
  exportBreakdownJson,
  exportBreakdownXlsx,
} from './engine/breakdownExportService';
import {
  buildAutoCameraOrbitKeyframes,
  loadRemoteGlbFromUrl,
  runAutoAnimateJob,
} from './pipeline/autoAnimateClient';
import { buildHarness3DModel } from './pipeline/harnessBuilder';
import {
  breakdownToHarnessSpec,
  HarnessBreakdownError,
  runHarnessBreakdownPipeline,
} from './pipeline/breakdownExtractor';
import {
  createSampleHarnessSpec,
  extractHarnessSpec,
} from './pipeline/harnessExtractor';
import { buildLocalBreakdownDocFromSources } from './pipeline/localBreakdownFallback';
import {
  buildExportBaseName,
  computeDocId,
  countNeedsReview,
  deleteDocSnapshot,
  loadDocHistory,
  saveDocSnapshot,
  type HarnessBreakdownDoc,
  type HighlightTarget,
} from './pipeline/breakdownTypes';
import type { HarnessSpec } from './pipeline/harnessTypes';
import {
  arrayBufferToBase64,
  downscalePagesForRetry,
  generateImageTiles,
  inspectPdfDocument,
  renderAllPdfPages,
  renderPdfPageToPng,
  type PdfPagePayload,
} from './pipeline/pdfAdapter';
import { pipelineRegistry, remoteImageTo3DService } from './pipeline/registry';
import {
  DEFAULT_PIPELINE_OPTIONS,
  type AutoJobSnapshot,
  type AutoJobStatus,
  type DrawingFormat,
  type DrawingInput,
  type PipelineOptions,
  type PipelineResult,
  type RemoteProviderStatus,
} from './pipeline/types';

type DockTab = 'drawing' | 'view' | 'animation' | 'bom' | 'export';

function dataUrlToBytes(dataUrl: string): ArrayBuffer {
  const commaIdx = dataUrl.indexOf(',');
  const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
  const bin = atob(base64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes.buffer;
}

function disposeObject3D(root: THREE.Group | null) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      obj.geometry?.dispose();
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      mats.forEach((m) => {
        if (!m) return;
        if ('map' in m && m.map instanceof THREE.Texture) m.map.dispose();
        if ('bumpMap' in m && m.bumpMap instanceof THREE.Texture) m.bumpMap.dispose();
        m.dispose();
      });
    }
  });
}

function detectFormat(fileName: string, mimeType: string): DrawingFormat | null {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.pdf') || mimeType === 'application/pdf') return 'pdf';
  if (lower.endsWith('.svg') || mimeType === 'image/svg+xml') return 'svg';
  if (lower.endsWith('.dxf')) return 'dxf';
  if (lower.endsWith('.webp') || mimeType === 'image/webp') return 'webp';
  if (lower.endsWith('.png') || mimeType === 'image/png') return 'png';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg') || mimeType === 'image/jpeg') return 'jpg';
  return null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function App() {
  const viewportRef = useRef<Viewport3DHandle>(null);
  const abortRef = useRef<AbortController | null>(null);
  const prevModelRef = useRef<THREE.Group | null>(null);

  const [activeTab, setActiveTab] = useState<DockTab>('drawing');
  const [dockOpen, setDockOpen] = useState(true);
  const [autoMode, setAutoMode] = useState(true);
  const [harnessMode, setHarnessMode] = useState(false);
  const [harnessSpec, setHarnessSpec] = useState<HarnessSpec | null>(null);
  const [breakdownDoc, setBreakdownDoc] = useState<HarnessBreakdownDoc | null>(null);
  const [breakdownError, setBreakdownError] = useState<string | null>(null);
  const [docHistory, setDocHistory] = useState<HarnessBreakdownDoc[]>(() => loadDocHistory());
  const [highlightTarget, setHighlightTarget] = useState<HighlightTarget | null>(null);

  const [currentInput, setCurrentInput] = useState<DrawingInput | null>(null);
  const [selectedAdapterId, setSelectedAdapterId] = useState<string>('local-svg-extrude');
  const [pipelineOptions, setPipelineOptions] = useState<PipelineOptions>(DEFAULT_PIPELINE_OPTIONS);
  const [pipelineResult, setPipelineResult] = useState<PipelineResult | null>(null);

  const [pdfThumbnails, setPdfThumbnails] = useState<PdfThumbnailItem[]>([]);
  const [isRenderingPdfPage, setIsRenderingPdfPage] = useState(false);

  const [isProcessing, setIsProcessing] = useState(false);
  const [progressPercent, setProgressPercent] = useState(0);
  const [progressStage, setProgressStage] = useState('');
  const [pipelineError, setPipelineError] = useState<string | null>(null);
  const [remoteStatus, setRemoteStatus] = useState<RemoteProviderStatus | null>(null);

  const [overlayVisible, setOverlayVisible] = useState(false);
  const [jobStatus, setJobStatus] = useState<AutoJobStatus | null>(null);
  const [jobMode, setJobMode] = useState<'gemini_vision' | 'external_api' | 'local_fallback' | null>(null);
  const [jobNotice, setJobNotice] = useState<string | null>(null);
  const [lastJobSnapshot, setLastJobSnapshot] = useState<AutoJobSnapshot | null>(null);

  const [viewportSettings, setViewportSettings] = useState<ViewportSettings>(
    DEFAULT_VIEWPORT_SETTINGS,
  );
  const [animationConfig, setAnimationConfig] = useState<AnimationConfig>(
    DEFAULT_ANIMATION_CONFIG,
  );
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);

  const [isExporting, setIsExporting] = useState(false);
  const [exportProgress, setExportProgress] = useState(0);
  const [exportStatus, setExportStatus] = useState<string | null>(null);

  const availableAdapters = useMemo(() => {
    if (!currentInput) return pipelineRegistry.list();
    return pipelineRegistry.listForInput(currentInput);
  }, [currentInput]);

  const swapModelResult = useCallback((result: PipelineResult) => {
    const old = prevModelRef.current;
    prevModelRef.current = result.group;
    setPipelineResult(result);
    if (old && old !== result.group) {
      setTimeout(() => disposeObject3D(old), 100);
    }
  }, []);

  const runManualPipeline = useCallback(
    async (input: DrawingInput, adapterId: string, options: PipelineOptions) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const adapter =
        pipelineRegistry.get(adapterId) || pipelineRegistry.getDefaultForInput(input);

      if (!adapter.canHandle(input)) {
        const fallback = pipelineRegistry.getDefaultForInput(input);
        setSelectedAdapterId(fallback.id);
        return runManualPipeline(input, fallback.id, options);
      }

      setIsProcessing(true);
      setPipelineError(null);
      setHarnessSpec(null);
      setBreakdownDoc(null);
      setHighlightTarget(null);
      setOverlayVisible(true);
      setJobStatus('generating_3d');
      setJobMode('local_fallback');
      setJobNotice(null);
      setProgressPercent(8);
      setProgressStage('Menyiapkan pipeline 3D...');

      try {
        const result = await adapter.generate(
          input,
          options,
          (p) => {
            if (!controller.signal.aborted) {
              setProgressPercent(p.percent);
              setProgressStage(p.stage);
            }
          },
          controller.signal,
        );
        if (controller.signal.aborted) {
          disposeObject3D(result.group);
          return;
        }
        swapModelResult(result);
        setProgressPercent(100);
        setProgressStage('Model 3D siap');
        setJobStatus('ready');
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Gagal mengubah gambar menjadi model 3D.';
        setPipelineError(msg);
        setJobStatus('error');
        setJobNotice(msg);
      } finally {
        if (!controller.signal.aborted) {
          setIsProcessing(false);
        }
      }
    },
    [swapModelResult],
  );

  const runHarnessPipeline = useCallback(
    async (
      input: DrawingInput,
      options: PipelineOptions,
      resetCameraView = true,
      forceBypassBlank = false,
    ) => {
      // Never auto-run Vision OCR on vector SVG/DXF files without raster image data
      if ((input.format === 'svg' || input.format === 'dxf') && !input.dataUrl) {
        setPipelineError(
          'File vektor SVG/DXF menggunakan mode ekstrusi standar. Unggah PDF/gambar Wire Harness untuk ekstraksi AI Vision.',
        );
        setOverlayVisible(true);
        setJobStatus('error');
        setJobNotice('Mode Wire Harness AI Vision memerlukan file PDF, PNG, JPG, atau WEBP.');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsProcessing(true);
      setPipelineError(null);
      setBreakdownError(null);
      setHighlightTarget(null);
      setOverlayVisible(true);
      setJobStatus('parsing_pdf');
      setJobMode(null);
      setJobNotice(null);
      setLastJobSnapshot(null);
      setProgressPercent(12);
      setProgressStage('Membaca Drawing...');

      try {
        let docId: string;
        let pageCount = input.pdfPageCount || 1;
        let pages: PdfPagePayload[] = [];
        let pdfBase64Fallback: string | undefined;

        if (input.format === 'pdf' && input.pdfBytes) {
          docId = await computeDocId(input.pdfBytes);
          const canSendPdfFallback = input.pdfBytes.byteLength <= 12 * 1024 * 1024;
          try {
            // Render thumbnails FIRST so real pageCount (`pdf.numPages`) & ink checks finish cleanly
            setProgressPercent(20);
            setProgressStage('Merender thumbnail PDF & memeriksa jumlah halaman asli...');
            const inspection = await inspectPdfDocument(input.pdfBytes, 24);
            if (controller.signal.aborted) return;
            setPdfThumbnails(inspection.thumbnails);
            pageCount = inspection.pageCount;

            setProgressPercent(32);
            setProgressStage(
              `Merender ${Math.min(pageCount, 8)} dari ${pageCount} halaman PDF (1800px, JPEG 0.85)...`,
            );
            const renderedAll = await renderAllPdfPages(input.pdfBytes, 1800, 8);
            pageCount = renderedAll.pageCount;
            pages = renderedAll.pages;
          } catch (renderErr) {
            console.warn('[PDF Renderer] Gagal di browser, beralih ke fallback PDF server:', renderErr);
            if (!canSendPdfFallback) {
              throw renderErr;
            }
            pdfBase64Fallback = arrayBufferToBase64(input.pdfBytes);
            setProgressStage('Render kanvas gagal — mengirim PDF langsung ke AI Vision server...');
          }

          // Always prepare native PDF fallback if browser canvas reported blank/empty pages
          const usablePages = forceBypassBlank
            ? pages
            : pages.filter((p) => !p.isBlank || p.hasContentStream || Boolean(p.text?.trim()));
          if (usablePages.length === 0 && canSendPdfFallback && !pdfBase64Fallback) {
            pdfBase64Fallback = arrayBufferToBase64(input.pdfBytes);
            setProgressStage('Halaman tampak tipis/kosong di browser — beralih ke PDF native server...');
          }
        } else if (input.dataUrl) {
          docId = await computeDocId(dataUrlToBytes(input.dataUrl));
          setProgressPercent(28);
          setProgressStage('Mengompres & menyiapkan crop ubin (1800px, JPEG 0.85)...');
          const tiled = await generateImageTiles(input.dataUrl, 1800);
          pages = [
            {
              pageNumber: 1,
              dataUrl: tiled.dataUrl,
              text: '',
              width: tiled.width,
              height: tiled.height,
              isBlank: forceBypassBlank ? false : tiled.isBlank,
              lowInk: tiled.lowInk,
              hasContentStream: forceBypassBlank ? true : undefined,
              tiles: tiled.tiles,
            },
          ];
        } else {
          throw new HarnessBreakdownError(
            'Tidak ada data gambar yang valid untuk ekstraksi Wire Harness.',
            { retryable: false, code: 'EMPTY_OR_INVALID_IMAGE', status: 400 },
          );
        }

        if (controller.signal.aborted) return;

        // Only filter out blank pages if we are NOT bypassing AND don't have a PDF fallback
        const candidatePages = forceBypassBlank
          ? pages.map((p) => ({ ...p, isBlank: false, hasContentStream: true }))
          : pages.filter((p) => !p.isBlank || p.hasContentStream || Boolean(p.text?.trim()));

        if (candidatePages.length === 0 && !pdfBase64Fallback) {
          throw new HarnessBreakdownError(
            'Halaman tampak kosong/putih. Klik "Paksa Proses (Bypass Cek Kosong)" jika file tetap berisi gambar.',
            { retryable: true, code: 'EMPTY_OR_INVALID_IMAGE', status: 400 },
          );
        }

        setJobStatus('generating_3d');
        setProgressPercent(50);
        setProgressStage('Menyusun Partlist Material & membaca kode EN/JP...');

        let doc: HarnessBreakdownDoc | null = null;
        let fallbackReason: string | null = null;

        // Pre-check server Vision availability so missing/placeholder GEMINI_API_KEY switches seamlessly to local mode
        let serverVisionAvailable = true;
        try {
          const statusRes = await fetch('/api/harness-breakdown/status', { signal: controller.signal });
          if (statusRes.ok) {
            const st = (await statusRes.json()) as {
              configured?: boolean;
              keyIsPlaceholder?: boolean;
              message?: string;
            };
            if (st.configured === false) {
              serverVisionAvailable = false;
              fallbackReason = st.keyIsPlaceholder
                ? 'GEMINI_API_KEY belum diisi dengan key aktif'
                : 'AI Vision belum dikonfigurasi di server';
            }
          }
        } catch {
          // Proceed normally if status endpoint isn't reachable — catch below will fall back cleanly
        }

        if (serverVisionAvailable && (candidatePages.length > 0 || pdfBase64Fallback)) {
          try {
            doc = await runHarnessBreakdownPipeline({
              docId,
              fileName: input.fileName,
              format: input.format,
              pageCount,
              pages: candidatePages,
              pdfBase64: pdfBase64Fallback,
              forceBypassBlankCheck: forceBypassBlank,
              signal: controller.signal,
            });
          } catch (firstErr) {
            if (controller.signal.aborted) return;
            const isBreakdownErr = firstErr instanceof HarnessBreakdownError;
            const status = isBreakdownErr ? firstErr.status ?? 0 : 0;
            const errCode = isBreakdownErr ? firstErr.code : '';
            const isKeyOrConfigFailure =
              status === 401 ||
              status === 403 ||
              status === 503 ||
              errCode === 'API_KEY_INVALID' ||
              errCode === 'API_KEY_MISSING' ||
              errCode === 'API_CONFIG_400';

            if (isKeyOrConfigFailure) {
              fallbackReason = 'GEMINI_API_KEY tidak tersedia atau belum valid';
            } else {
              const canLowResRetry =
                isBreakdownErr &&
                firstErr.retryable &&
                (status === 400 ||
                  status === 429 ||
                  status >= 500 ||
                  errCode === 'BAD_REQUEST_PAYLOAD');

              if (canLowResRetry) {
                try {
                  setProgressPercent(62);
                  const canPdfFallbackRetry =
                    input.format === 'pdf' &&
                    input.pdfBytes &&
                    input.pdfBytes.byteLength <= 12 * 1024 * 1024;
                  const compactPages =
                    candidatePages.length > 0
                      ? await downscalePagesForRetry(candidatePages, 1024, 0.78)
                      : [];
                  const retryPdfBase64 =
                    pdfBase64Fallback ||
                    (canPdfFallbackRetry ? arrayBufferToBase64(input.pdfBytes!) : undefined);
                  setProgressStage(
                    `Respons API (${status || 'error'}) — mencoba ulang 1x dengan resolusi ringan (1024px)...`,
                  );
                  if (controller.signal.aborted) return;

                  doc = await runHarnessBreakdownPipeline({
                    docId,
                    fileName: input.fileName,
                    format: input.format,
                    pageCount,
                    pages: compactPages,
                    pdfBase64: retryPdfBase64,
                    forceBypassBlankCheck: forceBypassBlank,
                    signal: controller.signal,
                  });
                } catch (retryErr) {
                  if (controller.signal.aborted) return;
                  fallbackReason =
                    retryErr instanceof Error
                      ? `AI Vision sementara tidak tersedia (${retryErr.message})`
                      : 'AI Vision sementara tidak tersedia';
                }
              } else {
                fallbackReason =
                  firstErr instanceof Error
                    ? `AI Vision tidak tersedia (${firstErr.message})`
                    : 'AI Vision tidak tersedia';
              }
            }
          }
        }

        if (controller.signal.aborted) return;

        // Seamless Local Fallback: PDF.js text layer + contour heuristic 3D skeleton + editable/TSV Partlist
        if (!doc) {
          setProgressPercent(70);
          setProgressStage('Menyusun draf Partlist lokal (PDF.js + heuristik 3D)...');
          const localInputForHeuristic: DrawingInput = {
            ...input,
            dataUrl: input.dataUrl || pages[0]?.dataUrl,
          };
          const localSpec = await extractHarnessSpec(localInputForHeuristic, controller.signal);
          if (controller.signal.aborted) return;
          doc = buildLocalBreakdownDocFromSources({
            docId,
            fileName: input.fileName,
            pageCount,
            pages,
            harnessSpec: localSpec,
            fallbackReason: fallbackReason || undefined,
          });
        }

        setBreakdownDoc(doc);
        setBreakdownError(null);
        setDocHistory(saveDocSnapshot(doc));

        const spec = breakdownToHarnessSpec(doc);
        setHarnessSpec(spec);
        setJobMode(
          doc.summary.extraction_mode === 'gemini_vision'
            ? 'gemini_vision'
            : doc.summary.extraction_mode === 'external_api'
              ? 'external_api'
              : 'local_fallback',
        );

        setJobStatus('rigging_motion');
        setProgressPercent(86);
        setProgressStage('Membuat Animasi 3D Wire Harness...');

        const result = buildHarness3DModel(spec, input, options.depth);
        swapModelResult(result);

        if (resetCameraView) {
          setAnimationConfig((prev) => ({
            ...prev,
            duration: 8,
            turntableEnabled: false,
            explodeEnabled: false,
            wireRoutingEnabled: true,
            connectorHighlightEnabled: true,
            cameraFollowEnabled: false,
            useCameraKeyframes: false,
          }));
          setCurrentTime(0);
          setIsPlaying(true);
        }

        const nrCount = countNeedsReview(doc);
        const ocCount = (doc.other_codes || []).length;
        const isLocalFallback = doc.summary.extraction_mode === 'local_fallback';
        setJobStatus('ready');
        setProgressPercent(100);
        setProgressStage(isLocalFallback ? 'Selesai (Mode Lokal)' : 'Selesai');
        setJobNotice(
          isLocalFallback
            ? `Draf lokal siap (${doc.summary.drawing_no}) · ${doc.wires.length} kabel · ${doc.connectors.length} konektor · edit atau Paste TSV di tab BOM`
            : `${doc.summary.drawing_no} (${doc.summary.rev_no}) · ${doc.wires.length} kabel · ${doc.connectors.length} konektor · ${doc.materials.length} material${ocCount > 0 ? ` · ${ocCount} kode AI` : ''}${nrCount > 0 ? ` · ${nrCount} perlu cek` : ''}`,
        );
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg =
          err instanceof Error
            ? err.message
            : 'Gagal memproses drawing. Silakan coba lagi.';
        // Final safety net: keep workflow usable via local draft instead of locking downloads
        try {
          const fallbackSpec = createSampleHarnessSpec(input.fileName);
          const draftDoc = buildLocalBreakdownDocFromSources({
            docId: `doc_local_${Date.now().toString(36)}`,
            fileName: input.fileName,
            pageCount: input.pdfPageCount || 1,
            pages: [],
            harnessSpec: fallbackSpec,
            fallbackReason: msg,
          });
          setBreakdownDoc(draftDoc);
          setBreakdownError(null);
          setDocHistory(saveDocSnapshot(draftDoc));
          setHarnessSpec(breakdownToHarnessSpec(draftDoc));
          const result = buildHarness3DModel(
            breakdownToHarnessSpec(draftDoc),
            input,
            options.depth,
          );
          swapModelResult(result);
          setJobMode('local_fallback');
          setJobStatus('ready');
          setProgressPercent(100);
          setProgressStage('Selesai (Draf Lokal)');
          setJobNotice('Beralih ke draf lokal — edit atau Paste TSV di tab BOM. Semua tombol unduh aktif.');
        } catch {
          setBreakdownError(msg);
          setPipelineError(msg);
          setJobStatus('error');
          setJobNotice(msg);
        }
      } finally {
        if (!controller.signal.aborted) {
          setIsProcessing(false);
        }
      }
    },
    [swapModelResult],
  );

  const runOneClickAutoPipeline = useCallback(
    async (input: DrawingInput, options: PipelineOptions) => {
      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      setIsProcessing(true);
      setPipelineError(null);
      setOverlayVisible(true);
      setJobStatus('queued');
      setJobMode(null);
      setJobNotice(null);
      setLastJobSnapshot(null);
      setProgressPercent(8);
      setProgressStage('Mengirim ke antrean /api/auto-animate...');

      try {
        const snapshot = await runAutoAnimateJob(
          input,
          options,
          (snap) => {
            if (controller.signal.aborted) return;
            setJobStatus(snap.status);
            setJobMode(snap.mode);
            setProgressPercent(snap.progress);
            setProgressStage(snap.stageLabel);
            if (snap.message) setJobNotice(snap.message);
          },
          controller.signal,
        );

        if (controller.signal.aborted) return;
        setLastJobSnapshot(snapshot);

        let result: PipelineResult;
        if (snapshot.glbUrl) {
          setJobStatus('generating_3d');
          setProgressStage('Memuat model GLB dari provider eksternal...');
          setProgressPercent(88);
          result = await loadRemoteGlbFromUrl(snapshot.glbUrl, input, controller.signal);
        } else {
          const localAdapter = pipelineRegistry.getDefaultForInput(input);
          setSelectedAdapterId(localAdapter.id);
          setJobStatus('generating_3d');
          setProgressStage(
            input.format === 'svg' || input.format === 'dxf'
              ? 'Mengekstrusi geometri vektor lokal...'
              : 'Membangun relief 3D di Web Worker...',
          );
          result = await localAdapter.generate(
            input,
            options,
            (p) => {
              if (!controller.signal.aborted) {
                setProgressPercent(Math.round(50 + p.percent * 0.44));
                setProgressStage(p.stage);
              }
            },
            controller.signal,
          );
        }

        if (controller.signal.aborted) {
          disposeObject3D(result.group);
          return;
        }

        swapModelResult(result);

        // Auto rig Turntable & smooth Camera Orbit keyframes and start playback
        setHarnessSpec(null);
        setBreakdownDoc(null);
        setHighlightTarget(null);
        const rec = snapshot.recommendedAnimation ?? {
          turntableEnabled: true,
          explodeEnabled: input.format === 'svg' || input.format === 'dxf',
          cameraOrbit: true,
          duration: 6,
        };
        setAnimationConfig((prev) => ({
          ...prev,
          duration: rec.duration,
          turntableEnabled: rec.turntableEnabled,
          explodeEnabled: rec.explodeEnabled,
          wireRoutingEnabled: false,
          connectorHighlightEnabled: false,
          cameraFollowEnabled: false,
          useCameraKeyframes: rec.cameraOrbit,
          cameraKeyframes: rec.cameraOrbit ? buildAutoCameraOrbitKeyframes(rec.duration) : [],
        }));
        setCurrentTime(0);
        setIsPlaying(true);

        setJobStatus('ready');
        setProgressPercent(100);
        setProgressStage(
          snapshot.mode === 'external_api'
            ? 'Animasi 3D siap diputar'
            : 'Animasi 3D siap diputar',
        );
        setJobNotice(snapshot.message || 'Turntable & Camera Orbit otomatis aktif.');
      } catch (err) {
        if (controller.signal.aborted) return;
        const msg = err instanceof Error ? err.message : 'Gagal menjalankan pipeline otomatis.';
        setPipelineError(msg);
        setJobStatus('error');
        setJobNotice(msg);
      } finally {
        if (!controller.signal.aborted) {
          setIsProcessing(false);
        }
      }
    },
    [swapModelResult],
  );

  // Check remote API status on mount
  useEffect(() => {
    const controller = new AbortController();
    remoteImageTo3DService.checkStatus(controller.signal).then(setRemoteStatus);
    return () => controller.abort();
  }, []);

  // Load initial sample drawing (Roda Gigi SVG) immediately on mount
  useEffect(() => {
    const initial = SAMPLE_DRAWINGS[0];
    setCurrentInput(initial);
    setSelectedAdapterId('local-svg-extrude');
    void runManualPipeline(initial, 'local-svg-extrude', DEFAULT_PIPELINE_OPTIONS);
    return () => {
      abortRef.current?.abort();
      disposeObject3D(prevModelRef.current);
      prevModelRef.current = null;
    };
  }, [runManualPipeline]);

  // Keyboard shortcuts: Space = Play/Pause, H = Hide/Show Dock, R = Reset Camera
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isField =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT');
      if (isField) return;

      if (e.code === 'Space') {
        e.preventDefault();
        setIsPlaying((prev) => !prev);
      } else if (e.key === 'h' || e.key === 'H') {
        setDockOpen((prev) => !prev);
      } else if (e.key === 'r' || e.key === 'R') {
        viewportRef.current?.resetCamera();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  const clearHarnessState = useCallback(() => {
    setHarnessMode(false);
    setHarnessSpec(null);
    setBreakdownDoc(null);
    setBreakdownError(null);
    setHighlightTarget(null);
    setPdfThumbnails([]);
    setIsRenderingPdfPage(false);
    setPipelineError(null);
    setLastJobSnapshot(null);
    setJobMode(null);
    setJobNotice(null);
    setJobStatus(null);
    setOverlayVisible(false);
  }, []);

  const handleSelectSample = (sample: SampleDrawing) => {
    setPdfThumbnails([]);
    if (sample.id === 'sample-harness') {
      setBreakdownError(null);
      setPipelineError(null);
      setHighlightTarget(null);
      const hydrated: DrawingInput = {
        ...sample,
        dataUrl: createSampleHarnessDrawingDataUrl(),
      };
      setCurrentInput(hydrated);
      setHarnessMode(true);
      void runHarnessPipeline(hydrated, pipelineOptions, true);
      return;
    }

    clearHarnessState();
    let hydrated: DrawingInput = { ...sample };
    if (sample.format === 'png' && !sample.dataUrl) {
      hydrated = { ...sample, dataUrl: createSampleRasterDataUrl() };
    }
    const defaultAdapter = pipelineRegistry.getDefaultForInput(hydrated);
    setCurrentInput(hydrated);
    setSelectedAdapterId(defaultAdapter.id);
    if (sample.format === 'svg' || sample.format === 'dxf') {
      setActiveTab((prev) => (prev === 'bom' ? 'drawing' : prev));
    }
    if (autoMode) {
      void runOneClickAutoPipeline(hydrated, pipelineOptions);
    } else {
      void runManualPipeline(hydrated, defaultAdapter.id, pipelineOptions);
    }
  };

  const handleUploadFile = async (file: File) => {
    const format = detectFormat(file.name, file.type);
    if (!format) {
      setPipelineError('Format tidak didukung. Gunakan file PDF, PNG, JPG, WEBP, SVG, atau DXF.');
      setOverlayVisible(true);
      setJobStatus('error');
      setJobNotice('Format file tidak didukung.');
      return;
    }

    if (file.size > 16 * 1024 * 1024) {
      setPipelineError('Ukuran file melebihi batas 16 MB.');
      setOverlayVisible(true);
      setJobStatus('error');
      setJobNotice('Ukuran file maksimal 16 MB.');
      return;
    }

    setPipelineError(null);
    setPdfThumbnails([]);

    try {
      let input: DrawingInput;
      let firstPdfPageIsBlank = false;
      let firstPdfHasText = false;

      if (format === 'pdf') {
        setOverlayVisible(true);
        setJobStatus('parsing_pdf');
        setProgressPercent(15);
        setProgressStage('Merender thumbnail & membaca jumlah halaman asli PDF...');
        const pdfBytes = await file.arrayBuffer();
        let pageCount = 1;
        let firstDataUrl = '';
        try {
          // Inspect & render thumbnails FIRST (awaited sequentially, exact pdf.numPages)
          const inspection = await inspectPdfDocument(pdfBytes, 24);
          pageCount = inspection.pageCount;
          setPdfThumbnails(inspection.thumbnails);
          const firstPage = await renderPdfPageToPng(pdfBytes, 1, 1280);
          firstDataUrl = firstPage.dataUrl;
          firstPdfPageIsBlank = firstPage.isBlank && !firstPage.hasContentStream;
          firstPdfHasText = Boolean(
            inspection.allPagesText[0]?.text && inspection.allPagesText[0].text.trim().length > 0,
          );
        } catch (pdfErr) {
          console.warn('[PDF Upload] Render kanvas gagal, lanjut dengan fallback server:', pdfErr);
          firstPdfPageIsBlank = false;
          firstPdfHasText = false;
        }
        input = {
          id: `upload-${Date.now()}`,
          fileName: file.name,
          format: 'pdf',
          mimeType: 'application/pdf',
          dataUrl: firstDataUrl || undefined,
          fileSize: file.size,
          pdfPageCount: pageCount,
          pdfSelectedPage: 1,
          pdfBytes,
        };
      } else if (format === 'svg' || format === 'dxf') {
        const textContent = await file.text();
        input = {
          id: `upload-${Date.now()}`,
          fileName: file.name,
          format,
          mimeType: file.type || (format === 'svg' ? 'image/svg+xml' : 'application/dxf'),
          textContent,
          fileSize: file.size,
        };
      } else {
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => resolve(String(reader.result));
          reader.onerror = () => reject(new Error('Gagal membaca file gambar.'));
          reader.readAsDataURL(file);
        });
        input = {
          id: `upload-${Date.now()}`,
          fileName: file.name,
          format,
          mimeType: file.type || `image/${format === 'jpg' ? 'jpeg' : format}`,
          dataUrl,
          fileSize: file.size,
        };
      }

      const defaultAdapter = pipelineRegistry.getDefaultForInput(input);
      setCurrentInput(input);
      setSelectedAdapterId(defaultAdapter.id);
      setActiveTab('drawing');

      // Guard: Keep SVG/DXF strictly local (no Vision API). Auto-run 3D Wire Harness + Partlist for PDF/image uploads!
      const isRasterOrPdf =
        format === 'pdf' || format === 'png' || format === 'jpg' || format === 'webp';

      if (isRasterOrPdf && autoMode) {
        setHarnessMode(true);
        setBreakdownDoc(null);
        setBreakdownError(null);
        // runHarnessPipeline handles native PDF fallback seamlessly even when canvas looks blank
        await runHarnessPipeline(input, pipelineOptions, true, false);
      } else if (format === 'pdf' && firstPdfPageIsBlank && !firstPdfHasText) {
        setPipelineError(
          'Halaman PDF #1 tampak tipis/kosong di browser. Pilih halaman lain atau klik "Paksa Proses" untuk memindai via server.',
        );
        setOverlayVisible(true);
        setJobStatus('error');
        setJobNotice('Halaman #1 tampak kosong — gunakan Paksa Proses jika tetap berisi gambar.');
      } else {
        clearHarnessState();
        if (format === 'svg' || format === 'dxf') {
          setActiveTab((prev) => (prev === 'bom' ? 'drawing' : prev));
        }
        if (autoMode) {
          await runOneClickAutoPipeline(input, pipelineOptions);
        } else {
          await runManualPipeline(input, defaultAdapter.id, pipelineOptions);
        }
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal membaca file.';
      setPipelineError(msg);
      setOverlayVisible(true);
      setJobStatus('error');
      setJobNotice(msg);
    }
  };

  const handleSelectPdfPage = async (pageNumber: number) => {
    if (!currentInput || currentInput.format !== 'pdf' || !currentInput.pdfBytes) return;
    if (pageNumber === currentInput.pdfSelectedPage) return;

    setIsRenderingPdfPage(true);
    setOverlayVisible(true);
    setJobStatus('parsing_pdf');
    setProgressPercent(20);
    setProgressStage(`Merender halaman PDF #${pageNumber}...`);
    try {
      const rendered = await renderPdfPageToPng(currentInput.pdfBytes, pageNumber, 1280);
      const updated: DrawingInput = {
        ...currentInput,
        pdfPageCount: rendered.pageCount,
        pdfSelectedPage: rendered.pageNumber,
        dataUrl: rendered.dataUrl,
      };
      setCurrentInput(updated);

      if (rendered.isBlank && !rendered.hasContentStream) {
        setPipelineError(
          `Halaman PDF #${pageNumber} tampak tipis/kosong di browser. Klik "Paksa Proses" jika tetap berisi gambar.`,
        );
        setJobStatus('error');
        setJobNotice(`Halaman #${pageNumber} tampak kosong — klik Paksa Proses atau pilih halaman lain.`);
        return;
      }

      if (harnessMode) {
        // Keep preview updated without spamming 4-Pass API on every thumbnail click;
        // user can click "Bangun Wire Harness 3D" / "Ekstrak BOM" explicitly.
        setJobStatus('ready');
        setProgressPercent(100);
        setProgressStage(`Pratinjau halaman #${pageNumber} siap`);
        setJobNotice(
          'Klik "Bangun Wire Harness 3D" atau "Ekstrak BOM" untuk memindai halaman ini.',
        );
      } else if (autoMode) {
        await runOneClickAutoPipeline(updated, pipelineOptions);
      } else {
        await runManualPipeline(updated, selectedAdapterId, pipelineOptions);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Gagal merender halaman PDF.';
      setPipelineError(msg);
      setJobStatus('error');
      setJobNotice(msg);
    } finally {
      setIsRenderingPdfPage(false);
    }
  };

  const handleAddCameraKeyframe = () => {
    const api = viewportRef.current;
    if (!api) return;
    const cam = api.captureCameraState();
    const kf: CameraKeyframe = {
      id: `kf_${Date.now()}`,
      time: Number(currentTime.toFixed(2)),
      label: `Sudut ${animationConfig.cameraKeyframes.length + 1}`,
      position: cam.position,
      target: cam.target,
    };
    setAnimationConfig((prev) => ({
      ...prev,
      cameraKeyframes: [...prev.cameraKeyframes, kf].sort((a, b) => a.time - b.time),
    }));
  };

  const handleDeleteKeyframe = (id: string) => {
    setAnimationConfig((prev) => ({
      ...prev,
      cameraKeyframes: prev.cameraKeyframes.filter((k) => k.id !== id),
    }));
  };

  const handleJumpKeyframe = (kf: CameraKeyframe) => {
    setIsPlaying(false);
    setCurrentTime(kf.time);
    viewportRef.current?.jumpToCameraState(kf.position, kf.target);
  };

  const handleUpdateBreakdownDoc = useCallback(
    (nextRaw: HarnessBreakdownDoc) => {
      const normalized: HarnessBreakdownDoc = {
        ...nextRaw,
        summary: {
          ...nextRaw.summary,
          total_wire: nextRaw.wires.length,
          updated_at: new Date().toISOString(),
        },
      };
      setBreakdownDoc(normalized);
      setDocHistory(saveDocSnapshot(normalized));

      const spec = breakdownToHarnessSpec(normalized);
      setHarnessSpec(spec);

      const syntheticInput: DrawingInput = currentInput ?? {
        id: normalized.summary.doc_id,
        fileName: normalized.summary.source_file_name,
        format: 'png',
        mimeType: 'image/png',
        fileSize: 0,
      };
      const rebuilt = buildHarness3DModel(spec, syntheticInput, pipelineOptions.depth);
      swapModelResult(rebuilt);
    },
    [currentInput, pipelineOptions.depth, swapModelResult],
  );

  const handleCreateLocalDraft = useCallback(() => {
    const fileName = currentInput?.fileName || 'draft_harness.pdf';
    const baseSpec = createSampleHarnessSpec(fileName);
    const draftDoc = buildLocalBreakdownDocFromSources({
      docId: `doc_draft_${Date.now().toString(36)}`,
      fileName,
      pageCount: currentInput?.pdfPageCount || 1,
      pages: [],
      harnessSpec: baseSpec,
      fallbackReason: 'Draf Partlist lokal dibuat — edit langsung atau tempel data dengan Paste TSV.',
    });
    setHarnessMode(true);
    setBreakdownError(null);
    setPipelineError(null);
    setBreakdownDoc(draftDoc);
    setDocHistory(saveDocSnapshot(draftDoc));
    const spec = breakdownToHarnessSpec(draftDoc);
    setHarnessSpec(spec);
    const syntheticInput: DrawingInput = currentInput ?? {
      id: draftDoc.summary.doc_id,
      fileName,
      format: 'pdf',
      mimeType: 'application/pdf',
      fileSize: 0,
    };
    const built = buildHarness3DModel(spec, syntheticInput, pipelineOptions.depth);
    swapModelResult(built);
    setOverlayVisible(true);
    setJobMode('local_fallback');
    setJobStatus('ready');
    setProgressPercent(100);
    setProgressStage('Selesai (Mode Lokal)');
    setJobNotice('Draf lokal aktif — silakan Paste TSV atau edit tabel, lalu unduh XLSX/CSV/MP4/GLB.');
  }, [currentInput, pipelineOptions.depth, swapModelResult]);

  const handleSelectHistoryDoc = useCallback(
    (docId: string) => {
      const found = docHistory.find((item) => item.summary.doc_id === docId);
      if (!found) return;
      setBreakdownDoc(found);
      setBreakdownError(null);
      setHighlightTarget(null);
      setHarnessMode(true);
      const spec = breakdownToHarnessSpec(found);
      setHarnessSpec(spec);
      const syntheticInput: DrawingInput = {
        id: found.summary.doc_id,
        fileName: found.summary.source_file_name,
        format: found.summary.source_file_name.toLowerCase().endsWith('.pdf') ? 'pdf' : 'png',
        mimeType: 'application/octet-stream',
        fileSize: 0,
        pdfPageCount: found.summary.page_count,
      };
      const rebuilt = buildHarness3DModel(spec, syntheticInput, pipelineOptions.depth);
      swapModelResult(rebuilt);
      setOverlayVisible(true);
      setJobStatus('ready');
      setJobMode(
        found.summary.extraction_mode === 'gemini_vision'
          ? 'gemini_vision'
          : found.summary.extraction_mode === 'external_api'
            ? 'external_api'
            : 'local_fallback',
      );
      setProgressPercent(100);
      setProgressStage('Snapshot dokumen dimuat');
      setJobNotice(
        `${found.summary.drawing_no} (${found.summary.rev_no}) · ${found.wires.length} kabel · ${(found.other_codes || []).length} kode AI`,
      );
    },
    [docHistory, pipelineOptions.depth, swapModelResult],
  );

  const handleDeleteHistoryDoc = useCallback(
    (docId: string) => {
      const next = deleteDocSnapshot(docId);
      setDocHistory(next);
      if (breakdownDoc?.summary.doc_id === docId) {
        if (next.length > 0) {
          handleSelectHistoryDoc(next[0].summary.doc_id);
        } else {
          setBreakdownDoc(null);
          setHighlightTarget(null);
        }
      }
    },
    [breakdownDoc, handleSelectHistoryDoc],
  );

  const getExportBaseFileName = useCallback(() => {
    if (breakdownDoc) return buildExportBaseName(breakdownDoc.summary);
    return pipelineResult?.sourceName || 'model_3d';
  }, [breakdownDoc, pipelineResult]);

  const handleExportXlsx = useCallback(() => {
    if (!breakdownDoc) return;
    try {
      const fileName = exportBreakdownXlsx(breakdownDoc);
      setExportStatus(`Berhasil mengekspor ${fileName} (4 sheet).`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor XLSX.');
    }
  }, [breakdownDoc]);

  const handleExportCsv = useCallback(() => {
    if (!breakdownDoc) return;
    try {
      const fileName = exportBreakdownCsv(breakdownDoc);
      setExportStatus(`Berhasil mengekspor ${fileName}.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor CSV.');
    }
  }, [breakdownDoc]);

  const handleExportJson = useCallback(() => {
    if (!breakdownDoc) return;
    try {
      const fileName = exportBreakdownJson(breakdownDoc);
      setExportStatus(`Berhasil mengekspor ${fileName}.`);
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor JSON.');
    }
  }, [breakdownDoc]);

  const handleExportGlb = async (includeAnimation: boolean) => {
    const baseName = getExportBaseFileName();
    if (lastJobSnapshot?.glbUrl && !includeAnimation) {
      try {
        const res = await fetch(lastJobSnapshot.glbUrl);
        if (res.ok) {
          const blob = await res.blob();
          const safe =
            baseName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') + '.glb';
          triggerBlobDownload(blob, safe);
          setExportStatus(`Berhasil mengunduh ${safe} (${formatBytes(blob.size)}).`);
          return;
        }
      } catch {
        // Fallback to local GLTFExporter
      }
    }

    if (!viewportRef.current || !pipelineResult) return;
    setIsExporting(true);
    setExportProgress(25);
    setExportStatus('Menyusun file GLB biner...');
    try {
      const res = await viewportRef.current.exportGlb(includeAnimation, baseName);
      setExportProgress(100);
      setExportStatus(
        `Berhasil mengunduh ${res.fileName} (${formatBytes(res.byteLength)})${
          res.hasAnimation ? ' dengan animasi' : ''
        }.`,
      );
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal mengekspor GLB.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleExportVideo = async (preferred: 'auto' | 'webm' | 'mp4') => {
    const baseName = getExportBaseFileName();
    if (lastJobSnapshot?.mp4Url && preferred !== 'webm') {
      try {
        const res = await fetch(lastJobSnapshot.mp4Url);
        if (res.ok) {
          const blob = await res.blob();
          const safe =
            baseName.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') + '.mp4';
          triggerBlobDownload(blob, safe);
          setExportStatus(`Video ${safe} (${formatBytes(blob.size)}) berhasil diunduh.`);
          return;
        }
      } catch {
        // Fallback to local canvas recording
      }
    }

    if (!viewportRef.current || !pipelineResult) return;
    setIsPlaying(false);
    setIsExporting(true);
    setExportProgress(0);
    setExportStatus('Menyiapkan perekam kanvas...');
    try {
      const res = await viewportRef.current.recordVideo({
        preferredFormat: preferred,
        fps: animationConfig.fps,
        fileNameBase: baseName,
        onProgress: (pct, label) => {
          setExportProgress(pct);
          setExportStatus(label);
        },
      });
      setExportProgress(100);
      setExportStatus(
        `Video ${res.fileName} (${formatBytes(res.byteLength)}) berhasil diunduh.`,
      );
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal merekam video.');
    } finally {
      setIsExporting(false);
    }
  };

  const handleSnapshotPng = async () => {
    if (!viewportRef.current || !pipelineResult) return;
    try {
      await viewportRef.current.captureSnapshotPng(getExportBaseFileName());
      setExportStatus('Snapshot PNG berhasil disimpan.');
    } catch (err) {
      setExportStatus(err instanceof Error ? err.message : 'Gagal menyimpan PNG.');
    }
  };

  const openTab = (tab: DockTab) => {
    setActiveTab(tab);
    setDockOpen(true);
  };

  const previewUrl =
    currentInput?.dataUrl ||
    (currentInput?.format === 'svg' && currentInput.textContent
      ? `data:image/svg+xml;charset=utf-8,${encodeURIComponent(currentInput.textContent)}`
      : null);

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#0E1116] text-[#E6EAF0]">
      {/* Zone 1 / 2 / 3 Top Bar Contract */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-8 border-b border-white/10 bg-[#12161D] px-6">
        <span className="text-base font-semibold tracking-tight text-white whitespace-nowrap shrink-0">
          Drawing-to-3D Animator
        </span>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium">
          {(
            [
              { id: 'drawing', label: 'Gambar' },
              { id: 'view', label: 'Tampilan' },
              { id: 'animation', label: 'Animasi' },
              { id: 'bom', label: 'BOM & Breakdown' },
              { id: 'export', label: 'Export' },
            ] as const
          ).map((item) => {
            const active = dockOpen && activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => openTab(item.id)}
                className={`border-b-2 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  active
                    ? 'border-blue-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-white'
                }`}
              >
                {item.label}
              </button>
            );
          })}
        </nav>

        <button
          type="button"
          onClick={() => openTab('export')}
          className="rounded-md bg-blue-600 px-4 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-blue-500 whitespace-nowrap shrink-0"
        >
          Export
        </button>
      </header>

      {/* Main Unobstructed 3D Viewport Area */}
      <main className="relative flex-1 min-h-0 overflow-hidden">
        <Viewport3D
          ref={viewportRef}
          modelGroup={pipelineResult?.group ?? null}
          viewportSettings={viewportSettings}
          animationConfig={animationConfig}
          isPlaying={isPlaying}
          currentTime={currentTime}
          highlightTarget={highlightTarget}
          onTimeChange={setCurrentTime}
          onPlaybackEnd={() => setIsPlaying(false)}
        />

        {/* Quiet Top-Left Unboxed Scene Metadata */}
        {(pipelineResult || currentInput) && (() => {
          const activeFileName = currentInput?.fileName || pipelineResult?.sourceName || '';
          const matchesActive = Boolean(
            pipelineResult && currentInput && pipelineResult.sourceName === currentInput.fileName,
          );
          const isPdfInput = currentInput?.format === 'pdf';
          const pdfPageLabel =
            isPdfInput && (currentInput?.pdfPageCount ?? 0) > 0
              ? `Hal ${currentInput?.pdfSelectedPage ?? 1}/${currentInput?.pdfPageCount}`
              : null;
          return (
            <div className="pointer-events-none absolute top-4 left-5 z-10 flex flex-wrap items-center gap-2 text-xs text-slate-300 max-w-[36vw]">
              <span className="truncate font-medium text-white">{activeFileName}</span>
              {pdfPageLabel && (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="font-mono-num text-slate-300 whitespace-nowrap">
                    {pdfPageLabel}
                  </span>
                </>
              )}
              {matchesActive && pipelineResult ? (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="font-mono-num text-slate-400 whitespace-nowrap">
                    {pipelineResult.parts.length} bagian
                  </span>
                  <span aria-hidden="true" className="hidden lg:inline text-slate-600">
                    ·
                  </span>
                  <span className="hidden lg:inline font-mono-num text-slate-400 whitespace-nowrap">
                    {pipelineResult.triangleCount.toLocaleString('id-ID')} segitiga
                  </span>
                </>
              ) : (
                <>
                  <span aria-hidden="true" className="text-slate-600">
                    ·
                  </span>
                  <span className="text-slate-400 whitespace-nowrap">
                    {isProcessing
                      ? 'Memindai...'
                      : breakdownError || pipelineError
                        ? 'Menunggu ekstraksi'
                        : 'Siap diproses'}
                  </span>
                </>
              )}
            </div>
          );
        })()}

        {/* Stage Progress Bar & Quick Download MP4/GLB Overlay */}
        <ViewportStatusOverlay
          visible={overlayVisible}
          status={jobStatus}
          progress={progressPercent}
          stageLabel={progressStage}
          mode={jobMode}
          notice={jobNotice}
          isExporting={isExporting}
          exportProgress={exportProgress}
          hasBreakdown={Boolean(breakdownDoc)}
          onDownloadXlsx={handleExportXlsx}
          onDownloadCsv={handleExportCsv}
          onDownloadMp4={() => void handleExportVideo('auto')}
          onDownloadGlb={() => void handleExportGlb(true)}
          onDismiss={() => setOverlayVisible(false)}
          onRetry={
            harnessMode &&
            currentInput &&
            currentInput.format !== 'svg' &&
            currentInput.format !== 'dxf'
              ? () => void runHarnessPipeline(currentInput, pipelineOptions, true, false)
              : undefined
          }
          onForceBypass={
            currentInput && (currentInput.format === 'pdf' || currentInput.format === 'png' || currentInput.format === 'jpg' || currentInput.format === 'webp')
              ? () => {
                  setHarnessMode(true);
                  void runHarnessPipeline(currentInput, pipelineOptions, true, true);
                }
              : undefined
          }
          isPdf={currentInput?.format === 'pdf'}
        />

        {/* Quiet Top-Right 2D Source Thumbnail Preview */}
        {previewUrl && (
          <div className="pointer-events-none absolute top-4 right-5 z-10 hidden sm:block">
            <div className="overflow-hidden rounded-lg border border-white/12 bg-[#141820]/90 p-1.5">
              <img
                src={previewUrl}
                alt={currentInput?.fileName || 'Pratinjau gambar sumber'}
                referrerPolicy="no-referrer"
                className="h-14 w-14 rounded object-contain bg-[#0E1116]"
              />
            </div>
          </div>
        )}

        {/* Unified Collapsible Bottom Control Dock (Zero Viewport Occlusion) */}
        <div
          className={`fixed bottom-4 left-1/2 z-20 -translate-x-1/2 transition-all duration-200 ${
            activeTab === 'bom' && dockOpen ? 'w-[min(1180px,96vw)]' : 'w-[min(980px,95vw)]'
          } ${dockOpen ? 'translate-y-0' : 'translate-y-[calc(100%-36px)]'}`}
        >
          {/* Dock Handle & Compact Status Bar */}
          <div className="flex items-center justify-between px-1 pb-1.5">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setDockOpen((prev) => !prev)}
                className="flex items-center gap-1.5 rounded-t-md rounded-b-sm border border-white/12 bg-[#141820] px-3 py-1 text-[11px] font-medium text-slate-200 transition-colors hover:bg-[#1C222D] hover:text-white whitespace-nowrap"
              >
                {dockOpen ? (
                  <>
                    <ChevronDown className="h-3.5 w-3.5 text-slate-400" />
                    <span>Sembunyikan Kontrol</span>
                  </>
                ) : (
                  <>
                    <ChevronUp className="h-3.5 w-3.5 text-slate-400" />
                    <span>Tampilkan Kontrol</span>
                  </>
                )}
              </button>
              {!dockOpen && (
                <button
                  type="button"
                  onClick={() => setIsPlaying((p) => !p)}
                  className="flex items-center gap-1.5 rounded-sm border border-white/12 bg-[#141820] px-2.5 py-1 font-mono-num text-[11px] text-slate-200 hover:bg-[#1C222D]"
                >
                  {isPlaying ? <Pause className="h-3 w-3" /> : <Play className="h-3 w-3" />}
                  <span>{formatTimecode(currentTime)}</span>
                </button>
              )}
            </div>
            <span className="hidden sm:inline text-[11px] text-slate-400">
              Drag orbit · Scroll zoom · Spasi putar · H kontrol
            </span>
          </div>

          {/* Solid Dark Studio Panel (no backdrop-filter over WebGL) */}
          <div className="overflow-hidden rounded-xl border border-white/12 bg-[#141820]/96 shadow-2xl">
            {/* Tab Strip */}
            <div className="flex items-center justify-between border-b border-white/10 px-4 py-2">
              <div className="flex items-center gap-1">
                {(
                  [
                    { id: 'drawing', label: 'Gambar & Pipeline' },
                    { id: 'view', label: 'Tampilan 3D' },
                    { id: 'animation', label: 'Animasi & Timeline' },
                    { id: 'bom', label: 'BOM & Breakdown' },
                    { id: 'export', label: 'Export' },
                  ] as const
                ).map((t) => {
                  const active = activeTab === t.id;
                  const nrBadge = t.id === 'bom' ? countNeedsReview(breakdownDoc) : 0;
                  return (
                    <button
                      key={t.id}
                      type="button"
                      onClick={() => setActiveTab(t.id)}
                      className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        active
                          ? 'bg-blue-600/20 text-blue-300 ring-1 ring-blue-500/40'
                          : 'text-slate-400 hover:bg-white/[0.05] hover:text-white'
                      }`}
                    >
                      <span>{t.label}</span>
                      {nrBadge > 0 && (
                        <span className="font-mono-num text-[10px] text-amber-300">
                          {nrBadge}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
              <span className="hidden md:inline font-mono-num text-[11px] text-slate-500">
                {breakdownDoc ? `${breakdownDoc.summary.drawing_no} · ` : autoMode ? 'Auto · ' : 'Manual · '}
                {animationConfig.fps} FPS
              </span>
            </div>

            {/* Tab Content */}
            <div
              className={`p-4 ${
                activeTab === 'bom' ? 'max-h-[42vh] overflow-y-auto studio-scroll' : ''
              }`}
            >
              {activeTab === 'drawing' && (
                <DockDrawingTab
                  currentInput={currentInput}
                  availableAdapters={availableAdapters}
                  selectedAdapterId={selectedAdapterId}
                  onSelectAdapter={(id) => {
                    setSelectedAdapterId(id);
                    if (currentInput && id !== 'remote-image-to-3d' && !autoMode) {
                      void runManualPipeline(currentInput, id, pipelineOptions);
                    }
                  }}
                  options={pipelineOptions}
                  onChangeOptions={setPipelineOptions}
                  onSelectSample={handleSelectSample}
                  onUploadFile={handleUploadFile}
                  onRebuild={() => {
                    if (!currentInput) return;
                    const isVectorFile =
                      currentInput.format === 'svg' || currentInput.format === 'dxf';
                    if (!isVectorFile && (harnessMode || autoMode)) {
                      setHarnessMode(true);
                      void runHarnessPipeline(currentInput, pipelineOptions, false);
                    } else if (autoMode) {
                      void runOneClickAutoPipeline(currentInput, pipelineOptions);
                    } else {
                      void runManualPipeline(currentInput, selectedAdapterId, pipelineOptions);
                    }
                  }}
                  isProcessing={isProcessing}
                  progressPercent={progressPercent}
                  progressStage={progressStage}
                  remoteStatus={remoteStatus}
                  errorMessage={pipelineError}
                  autoMode={autoMode}
                  onToggleAutoMode={setAutoMode}
                  pdfThumbnails={pdfThumbnails}
                  onSelectPdfPage={(p) => void handleSelectPdfPage(p)}
                  isRenderingPdfPage={isRenderingPdfPage}
                  harnessMode={harnessMode}
                  onToggleHarnessMode={(enabled) => {
                    if (!currentInput) return;
                    const isVectorFile =
                      currentInput.format === 'svg' || currentInput.format === 'dxf';
                    if (enabled && isVectorFile) {
                      clearHarnessState();
                      return;
                    }
                    setHarnessMode(enabled);
                    if (!enabled) {
                      setHarnessSpec(null);
                      setBreakdownDoc(null);
                      setBreakdownError(null);
                      setHighlightTarget(null);
                      void runManualPipeline(currentInput, selectedAdapterId, pipelineOptions);
                    }
                  }}
                  harnessSpec={harnessSpec}
                  hasModel={Boolean(pipelineResult)}
                  breakdownDoc={breakdownDoc}
                  isExporting={isExporting}
                  onDownloadXlsx={handleExportXlsx}
                  onDownloadCsv={handleExportCsv}
                  onDownloadVideo={() => void handleExportVideo('auto')}
                  onDownloadGlb={() => void handleExportGlb(true)}
                  onOpenPartlist={() => openTab('bom')}
                />
              )}

              {activeTab === 'view' && (
                <DockViewTab
                  settings={viewportSettings}
                  onChange={setViewportSettings}
                  onCameraPreset={(p) => viewportRef.current?.setCameraPreset(p)}
                  onResetCamera={() => viewportRef.current?.resetCamera()}
                />
              )}

              {activeTab === 'animation' && (
                <DockAnimationTab
                  config={animationConfig}
                  onChange={setAnimationConfig}
                  isPlaying={isPlaying}
                  onTogglePlay={() => setIsPlaying((p) => !p)}
                  onStop={() => {
                    setIsPlaying(false);
                    setCurrentTime(0);
                  }}
                  currentTime={currentTime}
                  onScrub={(t) => {
                    setIsPlaying(false);
                    setCurrentTime(t);
                  }}
                  onAddKeyframe={handleAddCameraKeyframe}
                  onDeleteKeyframe={handleDeleteKeyframe}
                  onJumpKeyframe={handleJumpKeyframe}
                  isHarness={Boolean(pipelineResult?.group.userData?.isHarness)}
                />
              )}

              {activeTab === 'bom' && (
                <DockBomTab
                  doc={breakdownDoc}
                  history={docHistory}
                  extractionError={breakdownError}
                  isProcessing={isProcessing}
                  onRetryExtraction={
                    currentInput &&
                    currentInput.format !== 'svg' &&
                    currentInput.format !== 'dxf'
                      ? () => void runHarnessPipeline(currentInput, pipelineOptions, true, false)
                      : undefined
                  }
                  onForceBypass={
                    currentInput && (currentInput.format === 'pdf' || currentInput.format === 'png' || currentInput.format === 'jpg' || currentInput.format === 'webp')
                      ? () => {
                          setHarnessMode(true);
                          void runHarnessPipeline(currentInput, pipelineOptions, true, true);
                        }
                      : undefined
                  }
                  onCreateLocalDraft={handleCreateLocalDraft}
                  onSelectHistoryDoc={handleSelectHistoryDoc}
                  onDeleteHistoryDoc={handleDeleteHistoryDoc}
                  onUpdateDoc={handleUpdateBreakdownDoc}
                  highlightTarget={highlightTarget}
                  onSelectHighlight={setHighlightTarget}
                  onExportXlsx={handleExportXlsx}
                  onExportCsv={handleExportCsv}
                  onExportJson={handleExportJson}
                />
              )}

              {activeTab === 'export' && (
                <DockExportTab
                  fps={animationConfig.fps}
                  duration={animationConfig.duration}
                  hasModel={Boolean(pipelineResult)}
                  onExportGlb={handleExportGlb}
                  onExportVideo={handleExportVideo}
                  onSnapshotPng={handleSnapshotPng}
                  isExporting={isExporting}
                  exportProgress={exportProgress}
                  exportStatus={exportStatus}
                  breakdownDoc={breakdownDoc}
                  onExportXlsx={handleExportXlsx}
                  onExportCsv={handleExportCsv}
                  onExportJson={handleExportJson}
                />
              )}
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
