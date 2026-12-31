import React from 'react';
import { Pause, Play, Square, Plus, Trash2, Repeat } from 'lucide-react';
import {
  formatTimecode,
  type AnimationConfig,
  type AxisMotion,
  type CameraKeyframe,
} from '../engine/animationTypes';

interface DockAnimationTabProps {
  config: AnimationConfig;
  onChange: (next: AnimationConfig) => void;
  isPlaying: boolean;
  onTogglePlay: () => void;
  onStop: () => void;
  currentTime: number;
  onScrub: (time: number) => void;
  onAddKeyframe: () => void;
  onDeleteKeyframe: (id: string) => void;
  onJumpKeyframe: (kf: CameraKeyframe) => void;
  isHarness?: boolean;
}

const FPS_OPTIONS: Array<24 | 30 | 60> = [24, 30, 60];

export function DockAnimationTab({
  config,
  onChange,
  isPlaying,
  onTogglePlay,
  onStop,
  currentTime,
  onScrub,
  onAddKeyframe,
  onDeleteKeyframe,
  onJumpKeyframe,
  isHarness = false,
}: DockAnimationTabProps) {
  const updateAxis = (
    key: 'moveX' | 'moveY' | 'moveZ' | 'rotX' | 'rotY' | 'rotZ',
    patch: Partial<AxisMotion>,
  ) => {
    onChange({
      ...config,
      [key]: { ...config[key], ...patch },
    });
  };

  const progressPct = Math.min(100, Math.max(0, (currentTime / Math.max(0.5, config.duration)) * 100));

  return (
    <div className="space-y-3.5">
      {/* Timeline & Playback Row */}
      <div className="flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={onTogglePlay}
            aria-label={isPlaying ? 'Jeda animasi' : 'Putar animasi'}
            className="flex h-8 items-center gap-1.5 rounded-md bg-blue-600 px-3 text-xs font-semibold text-white transition-colors hover:bg-blue-500 whitespace-nowrap"
          >
            {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
            <span>{isPlaying ? 'Jeda' : 'Putar'}</span>
          </button>
          <button
            type="button"
            onClick={onStop}
            aria-label="Hentikan dan ulangi"
            className="flex h-8 w-8 items-center justify-center rounded-md bg-white/[0.06] text-slate-300 transition-colors hover:bg-white/[0.12] hover:text-white"
          >
            <Square className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={() => onChange({ ...config, loop: !config.loop })}
            aria-label="Ulangi terus"
            title="Loop animasi"
            className={`flex h-8 w-8 items-center justify-center rounded-md transition-colors ${
              config.loop
                ? 'bg-blue-600/20 text-blue-400 ring-1 ring-blue-500/40'
                : 'bg-white/[0.06] text-slate-400 hover:text-white'
            }`}
          >
            <Repeat className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Interactive Scrubber with Camera Keyframe Diamonds */}
        <div className="relative flex-1 min-w-[180px] py-2">
          <div className="relative h-2 rounded-full bg-white/10">
            <div
              className="pointer-events-none absolute top-0 left-0 h-full rounded-full bg-blue-500/70"
              style={{ width: `${progressPct}%` }}
            />
            {config.cameraKeyframes.map((kf) => {
              const left = Math.min(100, Math.max(0, (kf.time / Math.max(0.5, config.duration)) * 100));
              return (
                <button
                  key={kf.id}
                  type="button"
                  title={`${kf.label} (${formatTimecode(kf.time)})`}
                  onClick={() => onJumpKeyframe(kf)}
                  style={{ left: `${left}%` }}
                  className="absolute top-1/2 z-10 h-3 w-3 -translate-x-1/2 -translate-y-1/2 rotate-45 border border-[#0E1116] bg-amber-400 transition-transform hover:scale-125"
                />
              );
            })}
          </div>
          <input
            type="range"
            min={0}
            max={config.duration}
            step={0.01}
            value={currentTime}
            onChange={(e) => onScrub(parseFloat(e.target.value))}
            aria-label="Scrubber timeline animasi"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
          />
        </div>

        {/* Timecode / Duration / FPS */}
        <div className="flex items-center gap-3 shrink-0 text-[11px]">
          <span className="font-mono-num text-slate-200">
            {formatTimecode(currentTime)} <span className="text-slate-500">/</span>{' '}
            {formatTimecode(config.duration)}
          </span>
          <label className="flex items-center gap-1.5 text-slate-400">
            <span>Durasi</span>
            <select
              value={config.duration}
              onChange={(e) =>
                onChange({ ...config, duration: parseInt(e.target.value, 10) })
              }
              className="rounded border border-white/12 bg-[#0E1116] px-1.5 py-1 font-mono-num text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              {[3, 4, 6, 8, 10, 12].map((sec) => (
                <option key={sec} value={sec}>
                  {sec}d
                </option>
              ))}
            </select>
          </label>
          <div className="flex items-center rounded-md bg-white/[0.04] p-0.5">
            {FPS_OPTIONS.map((fps) => (
              <button
                key={fps}
                type="button"
                onClick={() => onChange({ ...config, fps })}
                className={`rounded px-1.5 py-0.5 font-mono-num text-[11px] transition-colors ${
                  config.fps === fps
                    ? 'bg-blue-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {fps}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Presets, Per-Axis Controls & Camera Keyframes */}
      <div className="grid grid-cols-1 gap-4 border-t border-white/10 pt-3 md:grid-cols-[215px_1fr_240px]">
        {/* Main Presets */}
        <div className="space-y-1.5">
          <span className="block text-[11px] font-medium text-slate-300">
            {isHarness ? 'Preset Harness & Utama' : 'Preset Utama'}
          </span>
          <div className="space-y-1.5">
            {isHarness && (
              <>
                <label className="flex cursor-pointer items-center justify-between text-xs text-slate-200">
                  <span>Wire Routing Reveal</span>
                  <input
                    type="checkbox"
                    checked={config.wireRoutingEnabled}
                    onChange={(e) =>
                      onChange({ ...config, wireRoutingEnabled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded accent-blue-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-xs text-slate-200">
                  <span>Connector Highlight</span>
                  <input
                    type="checkbox"
                    checked={config.connectorHighlightEnabled}
                    onChange={(e) =>
                      onChange({ ...config, connectorHighlightEnabled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded accent-blue-500"
                  />
                </label>
                <label className="flex cursor-pointer items-center justify-between text-xs text-slate-200">
                  <span>Camera Follow</span>
                  <input
                    type="checkbox"
                    checked={config.cameraFollowEnabled}
                    onChange={(e) =>
                      onChange({ ...config, cameraFollowEnabled: e.target.checked })
                    }
                    className="h-3.5 w-3.5 rounded accent-blue-500"
                  />
                </label>
              </>
            )}
            <label className="flex cursor-pointer items-center justify-between text-xs text-slate-200">
              <span>Turntable 360°</span>
              <input
                type="checkbox"
                checked={config.turntableEnabled}
                onChange={(e) => onChange({ ...config, turntableEnabled: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-blue-500"
              />
            </label>
            <label className="flex cursor-pointer items-center justify-between text-xs text-slate-200">
              <span>Explode Lapisan</span>
              <input
                type="checkbox"
                checked={config.explodeEnabled}
                onChange={(e) => onChange({ ...config, explodeEnabled: e.target.checked })}
                className="h-3.5 w-3.5 rounded accent-blue-500"
              />
            </label>
            {config.explodeEnabled && (
              <div className="space-y-1">
                <div className="flex justify-between text-[11px] text-slate-400">
                  <span>Jarak Ledak</span>
                  <span className="font-mono-num">{config.explodeAmount.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  className="studio-slider w-full"
                  min={0.15}
                  max={1.8}
                  step={0.05}
                  value={config.explodeAmount}
                  onChange={(e) =>
                    onChange({ ...config, explodeAmount: parseFloat(e.target.value) })
                  }
                />
              </div>
            )}
          </div>
        </div>

        {/* Move / Rotate per axis */}
        <div className="grid grid-cols-2 gap-x-4 gap-y-2 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-300">Geser per Sumbu</span>
            {(['moveX', 'moveY', 'moveZ'] as const).map((key) => {
              const axis = key.slice(-1);
              const motion = config[key];
              return (
                <div key={key} className="flex items-center gap-2 text-[11px]">
                  <label className="flex w-10 cursor-pointer items-center gap-1 text-slate-300 shrink-0">
                    <input
                      type="checkbox"
                      checked={motion.enabled}
                      onChange={(e) => updateAxis(key, { enabled: e.target.checked })}
                      className="h-3 w-3 rounded accent-blue-500"
                    />
                    <span className="font-mono-num">{axis}</span>
                  </label>
                  <input
                    type="range"
                    disabled={!motion.enabled}
                    className="studio-slider flex-1 disabled:opacity-35"
                    min={0.1}
                    max={1.5}
                    step={0.05}
                    value={motion.amplitude}
                    onChange={(e) => updateAxis(key, { amplitude: parseFloat(e.target.value) })}
                  />
                  <span className="w-7 text-right font-mono-num text-slate-400">
                    {motion.amplitude.toFixed(1)}
                  </span>
                </div>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <span className="block text-[11px] font-medium text-slate-300">Rotasi per Sumbu</span>
            {(['rotX', 'rotY', 'rotZ'] as const).map((key) => {
              const axis = key.slice(-1);
              const motion = config[key];
              return (
                <div key={key} className="flex items-center gap-2 text-[11px]">
                  <label className="flex w-10 cursor-pointer items-center gap-1 text-slate-300 shrink-0">
                    <input
                      type="checkbox"
                      checked={motion.enabled}
                      onChange={(e) => updateAxis(key, { enabled: e.target.checked })}
                      className="h-3 w-3 rounded accent-blue-500"
                    />
                    <span className="font-mono-num">{axis}</span>
                  </label>
                  <input
                    type="range"
                    disabled={!motion.enabled}
                    className="studio-slider flex-1 disabled:opacity-35"
                    min={5}
                    max={90}
                    step={5}
                    value={motion.amplitude}
                    onChange={(e) => updateAxis(key, { amplitude: parseFloat(e.target.value) })}
                  />
                  <span className="w-8 text-right font-mono-num text-slate-400">
                    {motion.amplitude}°
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Camera Keyframes */}
        <div className="space-y-2 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
          <div className="flex items-center justify-between">
            <label className="flex cursor-pointer items-center gap-1.5 text-[11px] font-medium text-slate-300">
              <input
                type="checkbox"
                checked={config.useCameraKeyframes}
                onChange={(e) =>
                  onChange({ ...config, useCameraKeyframes: e.target.checked })
                }
                className="h-3 w-3 rounded accent-blue-500"
              />
              <span>Keyframe Kamera</span>
            </label>
            <button
              type="button"
              onClick={onAddKeyframe}
              className="flex items-center gap-1 rounded bg-white/[0.08] px-2 py-1 text-[11px] font-medium text-white transition-colors hover:bg-white/[0.15] whitespace-nowrap"
            >
              <Plus className="h-3 w-3" />
              <span>Simpan</span>
            </button>
          </div>

          {config.cameraKeyframes.length === 0 ? (
            <p className="text-[11px] leading-relaxed text-slate-500">
              Putar sudut kamera lalu klik Simpan untuk merekam posisi pada waktu timeline saat ini.
            </p>
          ) : (
            <div className="studio-scroll max-h-[76px] space-y-1 overflow-y-auto pr-1">
              {[...config.cameraKeyframes]
                .sort((a, b) => a.time - b.time)
                .map((kf) => (
                  <div
                    key={kf.id}
                    className="flex items-center justify-between rounded bg-white/[0.04] px-2 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => onJumpKeyframe(kf)}
                      className="flex items-center gap-2 text-left text-slate-200 hover:text-blue-400"
                    >
                      <span className="h-2 w-2 rotate-45 bg-amber-400 shrink-0" />
                      <span className="truncate">{kf.label}</span>
                      <span className="font-mono-num text-slate-500">
                        {formatTimecode(kf.time)}
                      </span>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteKeyframe(kf.id)}
                      aria-label={`Hapus ${kf.label}`}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
