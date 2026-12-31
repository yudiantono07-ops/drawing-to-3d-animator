import React from 'react';
import { Box, FileSpreadsheet, FileText, Film, X } from 'lucide-react';
import type { AutoJobStatus } from '../pipeline/types';

interface ViewportStatusOverlayProps {
  visible: boolean;
  status: AutoJobStatus | null;
  progress: number;
  stageLabel: string;
  mode: 'gemini_vision' | 'external_api' | 'local_fallback' | null;
  notice?: string | null;
  isExporting: boolean;
  exportProgress: number;
  hasBreakdown?: boolean;
  onDownloadXlsx?: () => void;
  onDownloadCsv?: () => void;
  onDownloadMp4: () => void;
  onDownloadGlb: () => void;
  onDismiss: () => void;
  onRetry?: () => void;
  onForceBypass?: () => void;
  isPdf: boolean;
}

const FLOW_STAGES: Array<{ id: AutoJobStatus; label: string }> = [
  { id: 'parsing_pdf', label: 'Membaca Drawing' },
  { id: 'generating_3d', label: 'Menyusun Partlist' },
  { id: 'rigging_motion', label: 'Membuat Animasi 3D' },
  { id: 'ready', label: 'Selesai' },
];

export function ViewportStatusOverlay({
  visible,
  status,
  progress,
  stageLabel,
  mode,
  notice,
  isExporting,
  exportProgress,
  hasBreakdown = false,
  onDownloadXlsx,
  onDownloadCsv,
  onDownloadMp4,
  onDownloadGlb,
  onDismiss,
  onRetry,
  onForceBypass,
}: ViewportStatusOverlayProps) {
  if (!visible || !status) return null;

  const normalizedStageId: AutoJobStatus = status === 'queued' ? 'parsing_pdf' : status;
  const activeIdx = Math.max(
    0,
    FLOW_STAGES.findIndex((s) => s.id === normalizedStageId),
  );
  const isBusy =
    status === 'queued' ||
    status === 'parsing_pdf' ||
    status === 'generating_3d' ||
    status === 'rigging_motion';

  return (
    <div className="pointer-events-auto absolute top-4 left-1/2 z-20 w-[min(640px,calc(100%-2rem))] -translate-x-1/2">
      <div className="rounded-lg border border-white/12 bg-[#141820]/96 px-4 py-2.5 shadow-xl">
        {isBusy && (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-3 text-xs">
              <span className="truncate font-medium text-white">{stageLabel}</span>
              <span className="font-mono-num text-blue-400 shrink-0">{progress}%</span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-blue-500 transition-all duration-200"
                style={{ width: `${Math.min(100, Math.max(5, progress))}%` }}
              />
            </div>
            <div className="flex items-center justify-between gap-2 text-[10px]">
              {FLOW_STAGES.map((st, idx) => {
                const done = idx < activeIdx;
                const current = idx === activeIdx;
                return (
                  <span
                    key={st.id}
                    className={
                      current
                        ? 'font-semibold text-blue-400 whitespace-nowrap'
                        : done
                          ? 'text-emerald-300 whitespace-nowrap'
                          : 'text-slate-500 whitespace-nowrap'
                    }
                  >
                    {done ? `✓ ${st.label}` : st.label}
                  </span>
                );
              })}
            </div>
          </div>
        )}

        {status === 'ready' && (
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-xs font-medium text-white">
                {stageLabel || 'Selesai'}
                {mode === 'gemini_vision' ? (
                  <span className="ml-2 font-normal text-emerald-300">· AI Vision (EN/JP)</span>
                ) : mode === 'local_fallback' ? (
                  <span className="ml-2 font-normal text-slate-400">· Mode Lokal</span>
                ) : mode === 'external_api' ? (
                  <span className="ml-2 font-normal text-blue-300">· API Eksternal</span>
                ) : null}
              </p>
              {notice && (
                <p className="mt-0.5 truncate text-[11px] text-slate-400" title={notice}>
                  {notice}
                </p>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-1.5 shrink-0">
              {hasBreakdown && onDownloadXlsx && (
                <button
                  type="button"
                  onClick={onDownloadXlsx}
                  className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
                >
                  <FileSpreadsheet className="h-3 w-3" />
                  <span>XLSX</span>
                </button>
              )}
              {hasBreakdown && onDownloadCsv && (
                <button
                  type="button"
                  onClick={onDownloadCsv}
                  className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-white/[0.15] whitespace-nowrap"
                >
                  <FileText className="h-3 w-3" />
                  <span>CSV</span>
                </button>
              )}
              <button
                type="button"
                disabled={isExporting}
                onClick={onDownloadMp4}
                className="flex items-center gap-1 rounded-md bg-blue-600 px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-blue-500 disabled:opacity-50 whitespace-nowrap"
              >
                <Film className="h-3 w-3" />
                <span>{isExporting ? `${exportProgress}%` : 'MP4/WebM'}</span>
              </button>
              <button
                type="button"
                disabled={isExporting}
                onClick={onDownloadGlb}
                className="flex items-center gap-1 rounded-md bg-white/[0.08] px-2.5 py-1.5 text-[11px] font-semibold text-white transition-colors hover:bg-white/[0.15] disabled:opacity-50 whitespace-nowrap"
              >
                <Box className="h-3 w-3" />
                <span>GLB</span>
              </button>
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Tutup notifikasi"
                className="ml-0.5 flex h-7 w-7 items-center justify-center rounded text-slate-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {status === 'error' && (
          <div className="flex items-center justify-between gap-3">
            <p className="min-w-0 flex-1 text-xs leading-snug text-rose-400">
              {notice || stageLabel}
            </p>
            <div className="flex items-center gap-1.5 shrink-0">
              {onForceBypass && (
                <button
                  type="button"
                  onClick={onForceBypass}
                  className="rounded-md bg-amber-500/20 px-2.5 py-1 text-[11px] font-semibold text-amber-200 ring-1 ring-amber-500/40 hover:bg-amber-500/30 whitespace-nowrap"
                >
                  Paksa Proses
                </button>
              )}
              {onRetry && (
                <button
                  type="button"
                  onClick={onRetry}
                  className="rounded-md bg-rose-500/20 px-2.5 py-1 text-[11px] font-semibold text-rose-200 ring-1 ring-rose-500/40 hover:bg-rose-500/30 whitespace-nowrap"
                >
                  Coba Lagi
                </button>
              )}
              <button
                type="button"
                onClick={onDismiss}
                aria-label="Tutup pesan kesalahan"
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-white/[0.08] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
