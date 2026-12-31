import React, { useRef, useState } from 'react';
import {
  Box,
  ChevronDown,
  ChevronUp,
  FileSpreadsheet,
  FileText,
  Film,
  RefreshCw,
  SlidersHorizontal,
  Upload,
} from 'lucide-react';
import { SAMPLE_DRAWINGS, type SampleDrawing } from '../data/sampleDrawings';
import {
  buildExportBaseName,
  countNeedsReview,
  type HarnessBreakdownDoc,
} from '../pipeline/breakdownTypes';
import type { HarnessSpec } from '../pipeline/harnessTypes';
import type {
  DrawingFormat,
  DrawingInput,
  DrawingTo3DPipelineService,
  PipelineOptions,
  RemoteProviderStatus,
} from '../pipeline/types';

export interface PdfThumbnailItem {
  pageNumber: number;
  dataUrl: string;
  isBlank?: boolean;
}

interface DockDrawingTabProps {
  currentInput: DrawingInput | null;
  availableAdapters: DrawingTo3DPipelineService[];
  selectedAdapterId: string;
  onSelectAdapter: (id: string) => void;
  options: PipelineOptions;
  onChangeOptions: (next: PipelineOptions) => void;
  onSelectSample: (sample: SampleDrawing) => void;
  onUploadFile: (file: File) => void;
  onRebuild: () => void;
  isProcessing: boolean;
  progressPercent: number;
  progressStage: string;
  remoteStatus: RemoteProviderStatus | null;
  errorMessage: string | null;
  autoMode: boolean;
  onToggleAutoMode: (enabled: boolean) => void;
  pdfThumbnails: PdfThumbnailItem[];
  onSelectPdfPage: (pageNumber: number) => void;
  isRenderingPdfPage: boolean;
  harnessMode: boolean;
  onToggleHarnessMode: (enabled: boolean) => void;
  harnessSpec: HarnessSpec | null;
  hasModel?: boolean;
  breakdownDoc?: HarnessBreakdownDoc | null;
  isExporting?: boolean;
  onDownloadXlsx?: () => void;
  onDownloadCsv?: () => void;
  onDownloadVideo?: () => void;
  onDownloadGlb?: () => void;
  onOpenPartlist?: () => void;
}

const ACCEPTED_EXT = '.png,.jpg,.jpeg,.webp,.svg,.dxf,.pdf';

export function DockDrawingTab({
  currentInput,
  availableAdapters,
  selectedAdapterId,
  onSelectAdapter,
  options,
  onChangeOptions,
  onSelectSample,
  onUploadFile,
  onRebuild,
  isProcessing,
  progressPercent,
  progressStage,
  remoteStatus,
  errorMessage,
  autoMode,
  onToggleAutoMode,
  pdfThumbnails,
  onSelectPdfPage,
  isRenderingPdfPage,
  harnessMode,
  onToggleHarnessMode,
  harnessSpec,
  hasModel = false,
  breakdownDoc = null,
  isExporting = false,
  onDownloadXlsx,
  onDownloadCsv,
  onDownloadVideo,
  onDownloadGlb,
  onOpenPartlist,
}: DockDrawingTabProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragging, setDragging] = useState(false);
  const [showAdvanced, setShowAdvanced] = useState(false);

  const isRaster =
    currentInput?.format === 'png' ||
    currentInput?.format === 'jpg' ||
    currentInput?.format === 'webp' ||
    currentInput?.format === 'pdf';
  const effectiveHarnessMode = harnessMode && isRaster;

  const formatLabel: Record<DrawingFormat, string> = {
    svg: 'SVG',
    dxf: 'DXF',
    png: 'PNG',
    jpg: 'JPG',
    webp: 'WEBP',
    pdf: 'PDF',
  };

  const handleFiles = (files: FileList | null) => {
    if (!files || files.length === 0) return;
    onUploadFile(files[0]);
  };

  const needsReviewCount = countNeedsReview(breakdownDoc);
  const exportName = breakdownDoc ? buildExportBaseName(breakdownDoc.summary) : null;

  return (
    <div className="space-y-3">
      {/* Primary 3-Step 1-Click Flow */}
      <div className="grid grid-cols-1 gap-3.5 md:grid-cols-[1.25fr_1fr_1.15fr]">
        {/* Step 1: Upload Drawing */}
        <div className="space-y-2">
          <div className="flex items-center justify-between text-[11px]">
            <span className="font-semibold text-white">1. Upload Drawing</span>
            {currentInput && (
              <span className="font-mono-num text-slate-400">{formatLabel[currentInput.format]}</span>
            )}
          </div>
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setDragging(true);
            }}
            onDragLeave={() => setDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragging(false);
              handleFiles(e.dataTransfer.files);
            }}
            onClick={() => inputRef.current?.click()}
            role="button"
            tabIndex={0}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                inputRef.current?.click();
              }
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-lg border border-dashed px-3 py-3 text-center transition-colors ${
              dragging
                ? 'border-blue-400 bg-blue-500/10 text-white'
                : 'border-white/18 bg-white/[0.03] text-slate-300 hover:border-blue-400/60 hover:bg-white/[0.06]'
            }`}
          >
            <Upload className="mb-1 h-4 w-4 text-blue-400" />
            <span className="text-xs font-semibold text-white">Pilih / Tarik File Drawing</span>
            <span className="mt-0.5 text-[11px] text-slate-400">
              PDF · PNG · JPG · WEBP · SVG · DXF
            </span>
            <input
              ref={inputRef}
              type="file"
              accept={ACCEPTED_EXT}
              className="hidden"
              onChange={(e) => {
                handleFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            {SAMPLE_DRAWINGS.map((sample) => {
              const active = currentInput?.id === sample.id;
              return (
                <button
                  key={sample.id}
                  type="button"
                  onClick={() => onSelectSample(sample)}
                  className={`rounded-md px-2 py-1 text-[11px] font-medium whitespace-nowrap shrink-0 transition-colors ${
                    active
                      ? 'bg-blue-600 text-white'
                      : 'bg-white/[0.05] text-slate-300 hover:bg-white/[0.1] hover:text-white'
                  }`}
                >
                  {sample.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Step 2: Auto Generate Status (3D Animation + Partlist) */}
        <div className="flex flex-col justify-between gap-2 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-3.5">
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-white">2. Auto Generate</span>
              {isProcessing && (
                <span className="font-mono-num text-blue-400">{progressPercent}%</span>
              )}
            </div>
            <p className="text-[11px] leading-relaxed text-slate-400">
              {isProcessing
                ? progressStage || 'Membaca drawing & menyusun 3D + Partlist...'
                : breakdownDoc
                  ? `${breakdownDoc.summary.drawing_no} (${breakdownDoc.summary.rev_no}) · ${breakdownDoc.wires.length} kabel · ${breakdownDoc.connectors.length} konektor · ${breakdownDoc.materials.length} material${needsReviewCount > 0 ? ` · ${needsReviewCount} perlu cek` : ''}`
                  : hasModel && currentInput
                    ? isRaster
                      ? 'Siap menghasilkan Animasi 3D Wire Harness & Partlist Material otomatis.'
                      : `Mode vektor ${formatLabel[currentInput.format]} aktif (ekstrusi 3D lokal + animasi).`
                    : 'Unggah PDF/gambar untuk membuat Animasi 3D & Partlist Material secara otomatis.'}
            </p>
            {isProcessing && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full bg-blue-500 transition-all duration-200"
                  style={{ width: `${Math.min(100, Math.max(5, progressPercent))}%` }}
                />
              </div>
            )}
            {breakdownDoc && onOpenPartlist && !isProcessing && (
              <button
                type="button"
                onClick={onOpenPartlist}
                className="text-[11px] font-medium text-blue-400 hover:text-blue-300"
              >
                Lihat &amp; edit tabel Partlist →
              </button>
            )}
          </div>

          <button
            type="button"
            disabled={isProcessing || !currentInput}
            onClick={onRebuild}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${isProcessing ? 'animate-spin' : ''}`} />
            <span>
              {isProcessing
                ? `Memproses (${progressPercent}%)`
                : isRaster
                  ? 'Generate Ulang 3D & Partlist'
                  : 'Bangun Ulang 3D'}
            </span>
          </button>
        </div>

        {/* Step 3: Direct Downloads */}
        <div className="flex flex-col justify-between gap-2 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-3.5">
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-semibold text-white">3. Download Hasil</span>
              {exportName && (
                <span className="truncate font-mono-num text-[10px] text-slate-400 max-w-[140px]">
                  {exportName}
                </span>
              )}
            </div>
            <p className="text-[11px] text-slate-400">
              {breakdownDoc
                ? 'Partlist, animasi, dan model 3D siap diunduh.'
                : 'Unduh video animasi & aset 3D (XLSX/CSV aktif setelah ekstraksi drawing).'}
            </p>
          </div>

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              disabled={!breakdownDoc || !onDownloadXlsx}
              onClick={onDownloadXlsx}
              className="flex items-center justify-center gap-1.5 rounded-md bg-emerald-600 px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <FileSpreadsheet className="h-3.5 w-3.5 shrink-0" />
              <span>Partlist XLSX</span>
            </button>
            <button
              type="button"
              disabled={!breakdownDoc || !onDownloadCsv}
              onClick={onDownloadCsv}
              className="flex items-center justify-center gap-1.5 rounded-md bg-white/[0.08] px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <FileText className="h-3.5 w-3.5 shrink-0" />
              <span>Partlist CSV</span>
            </button>
            <button
              type="button"
              disabled={!hasModel || isExporting || !onDownloadVideo}
              onClick={onDownloadVideo}
              className="flex items-center justify-center gap-1.5 rounded-md bg-blue-600/90 px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Film className="h-3.5 w-3.5 shrink-0" />
              <span>Video MP4/WebM</span>
            </button>
            <button
              type="button"
              disabled={!hasModel || isExporting || !onDownloadGlb}
              onClick={onDownloadGlb}
              className="flex items-center justify-center gap-1.5 rounded-md bg-white/[0.08] px-2.5 py-2 text-[11px] font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Box className="h-3.5 w-3.5 shrink-0" />
              <span>Model GLB</span>
            </button>
          </div>
        </div>
      </div>

      {/* Multi-page PDF Selector */}
      {currentInput?.format === 'pdf' &&
        (currentInput.pdfPageCount ?? 1) > 1 &&
        pdfThumbnails.length > 0 && (
          <div className="space-y-1.5 border-t border-white/10 pt-2.5">
            <div className="flex items-center justify-between text-[11px]">
              <span className="font-medium text-slate-300">
                Halaman PDF ({currentInput.pdfSelectedPage ?? 1} / {currentInput.pdfPageCount})
              </span>
              {isRenderingPdfPage && (
                <span className="text-blue-400">Merender halaman...</span>
              )}
            </div>
            <div className="studio-scroll flex items-center gap-2 overflow-x-auto pb-1">
              {pdfThumbnails.map((thumb) => {
                const active = (currentInput.pdfSelectedPage ?? 1) === thumb.pageNumber;
                return (
                  <button
                    key={thumb.pageNumber}
                    type="button"
                    disabled={isRenderingPdfPage || isProcessing}
                    onClick={() => onSelectPdfPage(thumb.pageNumber)}
                    className={`flex shrink-0 flex-col items-center gap-1 rounded-md border p-1 transition-colors ${
                      active
                        ? 'border-blue-500 bg-blue-600/15'
                        : 'border-white/10 bg-white/[0.03] hover:border-white/30'
                    }`}
                  >
                    <img
                      src={thumb.dataUrl}
                      alt={`Halaman PDF ${thumb.pageNumber}`}
                      referrerPolicy="no-referrer"
                      className="h-12 w-10 rounded-sm bg-white object-contain"
                    />
                    <span
                      className={`font-mono-num text-[10px] ${
                        thumb.isBlank ? 'text-amber-400' : 'text-slate-300'
                      }`}
                    >
                      Hal {thumb.pageNumber}
                      {thumb.isBlank ? ' · Tipis' : ''}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}

      {/* Error Row */}
      {errorMessage && !isProcessing && (
        <div className="border-t border-white/10 pt-2">
          <p className="text-xs text-rose-400">{errorMessage}</p>
        </div>
      )}

      {/* Collapsible Advanced Settings (hidden by default to keep main screen effortless) */}
      <div className="border-t border-white/10 pt-2">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex items-center gap-1.5 text-[11px] font-medium text-slate-400 transition-colors hover:text-white"
        >
          <SlidersHorizontal className="h-3.5 w-3.5" />
          <span>Pengaturan Lanjutan</span>
          {showAdvanced ? (
            <ChevronUp className="h-3.5 w-3.5" />
          ) : (
            <ChevronDown className="h-3.5 w-3.5" />
          )}
          {effectiveHarnessMode && harnessSpec && !showAdvanced && (
            <span className="ml-2 font-mono-num text-slate-500">
              · {harnessSpec.trunkSegments.length} trunk · {harnessSpec.branches.length} cabang ·{' '}
              {harnessSpec.connectors.length} konektor
            </span>
          )}
        </button>

        {showAdvanced && (
          <div className="mt-2.5 grid grid-cols-1 gap-3 rounded-lg border border-white/10 bg-[#0E1116]/70 p-3 md:grid-cols-3">
            {/* Mode switches */}
            <div className="space-y-2">
              <div className="flex items-center gap-1 rounded-md bg-white/[0.04] p-0.5">
                <button
                  type="button"
                  onClick={() => onToggleAutoMode(true)}
                  className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                    autoMode ? 'bg-blue-600 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Auto
                </button>
                <button
                  type="button"
                  onClick={() => onToggleAutoMode(false)}
                  className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                    !autoMode ? 'bg-white/[0.14] text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  Manual
                </button>
              </div>
              {isRaster && (
                <div className="flex items-center gap-1 rounded-md bg-white/[0.04] p-0.5">
                  <button
                    type="button"
                    onClick={() => onToggleHarnessMode(false)}
                    className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                      !effectiveHarnessMode
                        ? 'bg-white/[0.14] text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Relief 3D
                  </button>
                  <button
                    type="button"
                    onClick={() => onToggleHarnessMode(true)}
                    className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors ${
                      effectiveHarnessMode
                        ? 'bg-blue-600 text-white'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    Wire Harness
                  </button>
                </div>
              )}
              {!effectiveHarnessMode && (
                <select
                  value={selectedAdapterId}
                  onChange={(e) => onSelectAdapter(e.target.value)}
                  className="w-full rounded-md border border-white/12 bg-[#141820] px-2 py-1 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  {availableAdapters.map((adapter) => (
                    <option key={adapter.id} value={adapter.id}>
                      {adapter.name}
                    </option>
                  ))}
                </select>
              )}
              {remoteStatus && !remoteStatus.configured && !effectiveHarnessMode && (
                <p className="text-[10px] text-slate-500">Mode lokal aktif.</p>
              )}
            </div>

            {/* Geometry sliders */}
            <div className="grid grid-cols-2 gap-x-4 gap-y-2 md:col-span-2">
              <div className="space-y-1">
                <div className="flex items-center justify-between text-[11px]">
                  <span className="text-slate-300">Ketebalan</span>
                  <span className="font-mono-num text-slate-400">{options.depth.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  className="studio-slider w-full"
                  min={0.08}
                  max={1.4}
                  step={0.02}
                  value={options.depth}
                  onChange={(e) =>
                    onChangeOptions({ ...options, depth: parseFloat(e.target.value) })
                  }
                />
              </div>

              {!isRaster ? (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">Bevel Tepi</span>
                      <span className="font-mono-num text-slate-400">
                        {options.bevelSize.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="studio-slider w-full"
                      min={0}
                      max={0.14}
                      step={0.01}
                      value={options.bevelSize}
                      onChange={(e) =>
                        onChangeOptions({ ...options, bevelSize: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                  <div className="col-span-2 space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">Jarak Explode</span>
                      <span className="font-mono-num text-slate-400">
                        {options.explodeSpacing.toFixed(1)}x
                      </span>
                    </div>
                    <input
                      type="range"
                      className="studio-slider w-full"
                      min={0.4}
                      max={2.2}
                      step={0.1}
                      value={options.explodeSpacing}
                      onChange={(e) =>
                        onChangeOptions({ ...options, explodeSpacing: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                </>
              ) : (
                <>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">Tinggi Relief</span>
                      <span className="font-mono-num text-slate-400">
                        {options.reliefHeight.toFixed(2)}
                      </span>
                    </div>
                    <input
                      type="range"
                      className="studio-slider w-full"
                      min={0.1}
                      max={1.6}
                      step={0.05}
                      value={options.reliefHeight}
                      onChange={(e) =>
                        onChangeOptions({ ...options, reliefHeight: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">Resolusi Worker</span>
                      <span className="font-mono-num text-slate-400">{options.resolution}px</span>
                    </div>
                    <input
                      type="range"
                      className="studio-slider w-full"
                      min={48}
                      max={160}
                      step={16}
                      value={options.resolution}
                      onChange={(e) =>
                        onChangeOptions({ ...options, resolution: parseInt(e.target.value, 10) })
                      }
                    />
                  </div>
                  <div className="space-y-1">
                    <div className="flex items-center justify-between text-[11px]">
                      <span className="text-slate-300">Ambang Batas</span>
                      <span className="font-mono-num text-slate-400">
                        {Math.round(options.threshold * 100)}%
                      </span>
                    </div>
                    <input
                      type="range"
                      className="studio-slider w-full"
                      min={0}
                      max={0.6}
                      step={0.02}
                      value={options.threshold}
                      onChange={(e) =>
                        onChangeOptions({ ...options, threshold: parseFloat(e.target.value) })
                      }
                    />
                  </div>
                </>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
