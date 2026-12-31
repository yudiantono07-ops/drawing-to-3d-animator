import React, { useMemo, useState } from 'react';
import { Box, Camera, FileJson, FileSpreadsheet, FileText, Film } from 'lucide-react';
import { detectVideoMimeType } from '../engine/exportService';
import { buildExportBaseName, type HarnessBreakdownDoc } from '../pipeline/breakdownTypes';

interface DockExportTabProps {
  fps: number;
  duration: number;
  hasModel: boolean;
  onExportGlb: (includeAnimation: boolean) => Promise<void>;
  onExportVideo: (preferred: 'auto' | 'webm' | 'mp4') => Promise<void>;
  onSnapshotPng: () => Promise<void>;
  isExporting: boolean;
  exportProgress: number;
  exportStatus: string | null;
  breakdownDoc?: HarnessBreakdownDoc | null;
  onExportXlsx?: () => void;
  onExportCsv?: () => void;
  onExportJson?: () => void;
}

export function DockExportTab({
  fps,
  duration,
  hasModel,
  onExportGlb,
  onExportVideo,
  onSnapshotPng,
  isExporting,
  exportProgress,
  exportStatus,
  breakdownDoc = null,
  onExportXlsx,
  onExportCsv,
  onExportJson,
}: DockExportTabProps) {
  const [includeAnimation, setIncludeAnimation] = useState(true);
  const [videoPref, setVideoPref] = useState<'auto' | 'webm' | 'mp4'>('auto');

  const exportBaseName = useMemo(
    () => (breakdownDoc ? buildExportBaseName(breakdownDoc.summary) : null),
    [breakdownDoc],
  );

  const detected = useMemo(() => detectVideoMimeType(videoPref), [videoPref]);

  return (
    <div className="space-y-3">
      <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
        {/* Video Render Export */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between text-xs font-medium text-white">
            <span>Render Video Animasi</span>
            <span className="font-mono-num text-[11px] font-normal text-slate-400">
              {duration}d · {fps} FPS
            </span>
          </div>
          <div className="flex items-center gap-1 rounded-md bg-white/[0.04] p-0.5">
            {(['auto', 'webm', 'mp4'] as const).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setVideoPref(mode)}
                className={`flex-1 rounded py-1 text-[11px] font-medium transition-colors uppercase whitespace-nowrap ${
                  videoPref === mode
                    ? 'bg-white/[0.14] text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {mode === 'auto' ? 'Otomatis' : mode}
              </button>
            ))}
          </div>
          <button
            type="button"
            disabled={!hasModel || isExporting}
            onClick={() => onExportVideo(videoPref)}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-blue-600 px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-blue-500 disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            <Film className="h-3.5 w-3.5" />
            <span>Ekspor {detected.extension.toUpperCase()}</span>
          </button>
          <p className="text-[11px] text-slate-400">
            Codec terdeteksi: {detected.label}
          </p>
        </div>

        {/* GLB 3D Asset Export */}
        <div className="space-y-2.5 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <span className="block text-xs font-medium text-white">Aset 3D (GLB)</span>
          <label className="flex cursor-pointer items-center gap-2 text-[11px] text-slate-300">
            <input
              type="checkbox"
              checked={includeAnimation}
              onChange={(e) => setIncludeAnimation(e.target.checked)}
              className="h-3.5 w-3.5 rounded accent-blue-500"
            />
            <span>Sertakan klip animasi aktif (AnimationClip)</span>
          </label>
          <button
            type="button"
            disabled={!hasModel || isExporting}
            onClick={() => onExportGlb(includeAnimation)}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-white/[0.08] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            <Box className="h-3.5 w-3.5" />
            <span>Unduh File .GLB</span>
          </button>
          <p className="text-[11px] text-slate-400">
            Kompatibel dengan Blender, Unity, Godot &amp; Web.
          </p>
        </div>

        {/* PNG Snapshot */}
        <div className="space-y-2.5 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <span className="block text-xs font-medium text-white">Tangkapan Frame</span>
          <p className="text-[11px] leading-relaxed text-slate-400">
            Simpan tampilan viewport 3D saat ini sebagai gambar PNG resolusi penuh.
          </p>
          <button
            type="button"
            disabled={!hasModel || isExporting}
            onClick={onSnapshotPng}
            className="flex w-full items-center justify-center gap-2 rounded-md bg-white/[0.08] px-3 py-2 text-xs font-semibold text-white transition-colors hover:bg-white/[0.14] disabled:cursor-not-allowed disabled:opacity-50 whitespace-nowrap"
          >
            <Camera className="h-3.5 w-3.5" />
            <span>Simpan Snapshot PNG</span>
          </button>
        </div>
      </div>

      {/* Harness BOM & Specification Export Pack */}
      {breakdownDoc && exportBaseName && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-white/10 pt-3">
          <div className="space-y-0.5">
            <span className="block text-xs font-medium text-white">
              Paket Ekspor BOM &amp; Breakdown Wire Harness
            </span>
            <p className="text-[11px] text-slate-400">
              Nama file ter-sanitasi:{' '}
              <span className="font-mono-num text-blue-300">{exportBaseName}.*</span>
              <span className="mx-1.5 text-slate-600">·</span>
              <span>Sheet: Ringkasan, Wire List, Connector, Materials, Kode AI</span>
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {onExportXlsx && (
              <button
                type="button"
                onClick={onExportXlsx}
                className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white transition-colors hover:bg-emerald-500 whitespace-nowrap"
              >
                <FileSpreadsheet className="h-3.5 w-3.5" />
                <span>Ekspor XLSX (5 Sheet)</span>
              </button>
            )}
            {onExportCsv && (
              <button
                type="button"
                onClick={onExportCsv}
                className="flex items-center gap-1.5 rounded-md bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] whitespace-nowrap"
              >
                <FileText className="h-3.5 w-3.5" />
                <span>Ekspor CSV</span>
              </button>
            )}
            {onExportJson && (
              <button
                type="button"
                onClick={onExportJson}
                className="flex items-center gap-1.5 rounded-md bg-white/[0.08] px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-white/[0.14] whitespace-nowrap"
              >
                <FileJson className="h-3.5 w-3.5" />
                <span>Ekspor Spec JSON</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Status / Progress bar */}
      {(isExporting || exportStatus) && (
        <div className="space-y-1.5 border-t border-white/10 pt-2.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-slate-200">{exportStatus || 'Memproses ekspor...'}</span>
            {isExporting && (
              <span className="font-mono-num text-blue-400">{exportProgress}%</span>
            )}
          </div>
          {isExporting && (
            <div className="h-1 w-full overflow-hidden rounded-full bg-white/10">
              <div
                className="h-full bg-blue-500 transition-all duration-150"
                style={{ width: `${Math.min(100, Math.max(4, exportProgress))}%` }}
              />
            </div>
          )}
        </div>
      )}
    </div>
  );
}
