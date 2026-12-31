import React from 'react';
import { RotateCcw } from 'lucide-react';
import type {
  CameraPreset,
  LightingPreset,
  MaterialFinish,
  ViewportSettings,
} from '../engine/animationTypes';

interface DockViewTabProps {
  settings: ViewportSettings;
  onChange: (next: ViewportSettings) => void;
  onCameraPreset: (preset: CameraPreset) => void;
  onResetCamera: () => void;
}

const CAMERA_PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'iso', label: 'Isometrik' },
  { id: 'front', label: 'Depan' },
  { id: 'top', label: 'Atas' },
  { id: 'side', label: 'Samping' },
];

const LIGHTING_PRESETS: Array<{ id: LightingPreset; label: string }> = [
  { id: 'studio', label: 'Studio' },
  { id: 'dramatic', label: 'Dramatis' },
  { id: 'technical', label: 'Teknis' },
  { id: 'warm', label: 'Hangat' },
];

const FINISHES: Array<{ id: MaterialFinish; label: string; swatch: string }> = [
  { id: 'original', label: 'Asli', swatch: 'linear-gradient(135deg,#3B82F6,#94A3B8)' },
  { id: 'aluminum', label: 'Aluminium', swatch: 'linear-gradient(135deg,#E2E8F0,#64748B)' },
  { id: 'matte', label: 'Resin Matte', swatch: 'linear-gradient(135deg,#E5E7EB,#9CA3AF)' },
  { id: 'copper', label: 'Tembaga', swatch: 'linear-gradient(135deg,#E0956B,#8B4A2B)' },
  { id: 'frosted', label: 'Kaca Frosted', swatch: 'linear-gradient(135deg,#BFDBFE,#60A5FA)' },
];

export function DockViewTab({
  settings,
  onChange,
  onCameraPreset,
  onResetCamera,
}: DockViewTabProps) {
  return (
    <div className="grid grid-cols-1 gap-4 md:grid-cols-[1fr_1.15fr_1fr]">
      {/* Camera Presets */}
      <div className="space-y-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[11px] font-medium text-slate-300">Sudut Kamera</span>
          <button
            type="button"
            onClick={onResetCamera}
            className="flex items-center gap-1 text-[11px] text-slate-400 transition-colors hover:text-white whitespace-nowrap"
          >
            <RotateCcw className="h-3 w-3" />
            <span>Reset</span>
          </button>
        </div>
        <div className="grid grid-cols-4 gap-1.5">
          {CAMERA_PRESETS.map((preset) => (
            <button
              key={preset.id}
              type="button"
              onClick={() => onCameraPreset(preset.id)}
              className="rounded-md bg-white/[0.05] px-2 py-1.5 text-[11px] font-medium text-slate-200 transition-colors hover:bg-white/[0.12] hover:text-white whitespace-nowrap"
            >
              {preset.label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-3 pt-1 text-[11px] text-slate-300">
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
            <input
              type="checkbox"
              checked={settings.showGrid}
              onChange={(e) => onChange({ ...settings, showGrid: e.target.checked })}
              className="h-3.5 w-3.5 rounded accent-blue-500"
            />
            <span>Grid</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
            <input
              type="checkbox"
              checked={settings.showWireframe}
              onChange={(e) => onChange({ ...settings, showWireframe: e.target.checked })}
              className="h-3.5 w-3.5 rounded accent-blue-500"
            />
            <span>Wireframe</span>
          </label>
          <label className="flex cursor-pointer items-center gap-1.5 whitespace-nowrap">
            <input
              type="checkbox"
              checked={settings.showAxes}
              onChange={(e) => onChange({ ...settings, showAxes: e.target.checked })}
              className="h-3.5 w-3.5 rounded accent-blue-500"
            />
            <span>Sumbu XYZ</span>
          </label>
        </div>
      </div>

      {/* Lighting */}
      <div className="space-y-2.5 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
        <span className="block text-[11px] font-medium text-slate-300">Pencahayaan</span>
        <div className="grid grid-cols-4 gap-1 p-0.5 rounded-md bg-white/[0.04]">
          {LIGHTING_PRESETS.map((p) => {
            const active = settings.lightingPreset === p.id;
            return (
              <button
                key={p.id}
                type="button"
                onClick={() => onChange({ ...settings, lightingPreset: p.id })}
                className={`rounded px-2 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active ? 'bg-blue-600 text-white' : 'text-slate-300 hover:text-white'
                }`}
              >
                {p.label}
              </button>
            );
          })}
        </div>
        <div className="grid grid-cols-2 gap-3 pt-0.5">
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400">Intensitas Key</span>
              <span className="font-mono-num text-slate-300">
                {settings.keyLightIntensity.toFixed(1)}
              </span>
            </div>
            <input
              type="range"
              className="studio-slider w-full"
              min={0.4}
              max={4.2}
              step={0.1}
              value={settings.keyLightIntensity}
              onChange={(e) =>
                onChange({ ...settings, keyLightIntensity: parseFloat(e.target.value) })
              }
            />
          </div>
          <div className="space-y-1">
            <div className="flex justify-between text-[11px]">
              <span className="text-slate-400">Eksposur</span>
              <span className="font-mono-num text-slate-300">
                {settings.autoExposure.toFixed(2)}
              </span>
            </div>
            <input
              type="range"
              className="studio-slider w-full"
              min={0.6}
              max={1.6}
              step={0.05}
              value={settings.autoExposure}
              onChange={(e) =>
                onChange({ ...settings, autoExposure: parseFloat(e.target.value) })
              }
            />
          </div>
        </div>
      </div>

      {/* Material Finishes */}
      <div className="space-y-2.5 border-t border-white/10 pt-3 md:border-t-0 md:border-l md:pt-0 md:pl-4">
        <span className="block text-[11px] font-medium text-slate-300">Material Permukaan</span>
        <div className="grid grid-cols-2 gap-1.5">
          {FINISHES.map((f) => {
            const active = settings.materialFinish === f.id;
            return (
              <button
                key={f.id}
                type="button"
                onClick={() => onChange({ ...settings, materialFinish: f.id })}
                className={`flex items-center gap-2 rounded-md px-2.5 py-1.5 text-[11px] font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-blue-600/20 text-white ring-1 ring-blue-500'
                    : 'bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-white'
                }`}
              >
                <span
                  className="h-3 w-3 shrink-0 rounded-full border border-white/20"
                  style={{ background: f.swatch }}
                />
                <span className="truncate">{f.label}</span>
              </button>
            );
          })}
        </div>
      </div>
    </div>
  );
}
