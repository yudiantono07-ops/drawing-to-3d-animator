export type LightingPreset = 'studio' | 'dramatic' | 'technical' | 'warm';
export type MaterialFinish = 'original' | 'aluminum' | 'matte' | 'copper' | 'frosted';
export type CameraPreset = 'iso' | 'front' | 'top' | 'side';

export interface CameraKeyframe {
  id: string;
  time: number;
  label: string;
  position: [number, number, number];
  target: [number, number, number];
}

export interface AxisMotion {
  enabled: boolean;
  amplitude: number;
  frequency: number;
}

export interface AnimationConfig {
  duration: number;
  fps: 24 | 30 | 60;
  loop: boolean;
  turntableEnabled: boolean;
  turntableRevolutions: number;
  explodeEnabled: boolean;
  explodeAmount: number;
  wireRoutingEnabled: boolean;
  connectorHighlightEnabled: boolean;
  cameraFollowEnabled: boolean;
  moveX: AxisMotion;
  moveY: AxisMotion;
  moveZ: AxisMotion;
  rotX: AxisMotion;
  rotY: AxisMotion;
  rotZ: AxisMotion;
  cameraKeyframes: CameraKeyframe[];
  useCameraKeyframes: boolean;
}

export interface ViewportSettings {
  lightingPreset: LightingPreset;
  keyLightIntensity: number;
  showGrid: boolean;
  showWireframe: boolean;
  showAxes: boolean;
  materialFinish: MaterialFinish;
  autoExposure: number;
}

export const DEFAULT_ANIMATION_CONFIG: AnimationConfig = {
  duration: 6,
  fps: 30,
  loop: true,
  turntableEnabled: true,
  turntableRevolutions: 1,
  explodeEnabled: false,
  explodeAmount: 0.75,
  wireRoutingEnabled: false,
  connectorHighlightEnabled: false,
  cameraFollowEnabled: false,
  moveX: { enabled: false, amplitude: 0.6, frequency: 1 },
  moveY: { enabled: false, amplitude: 0.35, frequency: 1 },
  moveZ: { enabled: false, amplitude: 0.5, frequency: 1 },
  rotX: { enabled: false, amplitude: 25, frequency: 1 },
  rotY: { enabled: false, amplitude: 35, frequency: 1 },
  rotZ: { enabled: false, amplitude: 20, frequency: 1 },
  cameraKeyframes: [],
  useCameraKeyframes: true,
};

export const DEFAULT_VIEWPORT_SETTINGS: ViewportSettings = {
  lightingPreset: 'studio',
  keyLightIntensity: 2.4,
  showGrid: true,
  showWireframe: false,
  showAxes: false,
  materialFinish: 'original',
  autoExposure: 1.08,
};

export function easeInOutCubic(t: number): number {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

/**
 * Evaluate smooth explode factor [0..1] over a normalized loop cycle [0..1].
 * Ramps up smoothly, holds briefly, then smoothly reassembles.
 */
export function evaluateExplodeFactor(normT: number, enabled: boolean, amount: number): number {
  if (!enabled) return 0;
  // Smooth pulse: 0 -> 1 -> 1 -> 0 across the clip
  let wave: number;
  if (normT < 0.38) {
    wave = easeInOutCubic(normT / 0.38);
  } else if (normT < 0.62) {
    wave = 1;
  } else {
    wave = easeInOutCubic(1 - (normT - 0.62) / 0.38);
  }
  return wave * amount;
}

/**
 * Interpolate sorted camera keyframes smoothly at timestamp t.
 */
export function sampleCameraKeyframes(
  keyframes: CameraKeyframe[],
  time: number,
): { position: [number, number, number]; target: [number, number, number] } | null {
  if (keyframes.length === 0) return null;
  const sorted = [...keyframes].sort((a, b) => a.time - b.time);
  if (sorted.length === 1 || time <= sorted[0].time) {
    return { position: [...sorted[0].position], target: [...sorted[0].target] };
  }
  const last = sorted[sorted.length - 1];
  if (time >= last.time) {
    return { position: [...last.position], target: [...last.target] };
  }

  for (let i = 0; i < sorted.length - 1; i++) {
    const a = sorted[i];
    const b = sorted[i + 1];
    if (time >= a.time && time <= b.time) {
      const span = Math.max(0.0001, b.time - a.time);
      const u = easeInOutCubic((time - a.time) / span);
      return {
        position: [
          a.position[0] + (b.position[0] - a.position[0]) * u,
          a.position[1] + (b.position[1] - a.position[1]) * u,
          a.position[2] + (b.position[2] - a.position[2]) * u,
        ],
        target: [
          a.target[0] + (b.target[0] - a.target[0]) * u,
          a.target[1] + (b.target[1] - a.target[1]) * u,
          a.target[2] + (b.target[2] - a.target[2]) * u,
        ],
      };
    }
  }
  return null;
}

export function formatTimecode(seconds: number): string {
  const s = Math.max(0, seconds);
  const mins = Math.floor(s / 60);
  const secs = Math.floor(s % 60);
  const hundredths = Math.floor((s % 1) * 100);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`;
}
