import * as THREE from 'three';
import { GLTFExporter } from 'three/examples/jsm/exporters/GLTFExporter.js';
import { evaluateExplodeFactor, type AnimationConfig } from './animationTypes';

function buildExportAnimationClip(root: THREE.Group, anim: AnimationConfig): THREE.AnimationClip | null {
  const duration = Math.max(0.5, anim.duration);
  const fps = Math.min(30, anim.fps);
  const sampleCount = Math.max(8, Math.round(duration * fps));
  const times: number[] = [];
  const rootPosValues: number[] = [];
  const rootQuatValues: number[] = [];

  const euler = new THREE.Euler(0, 0, 0, 'YXZ');
  const quat = new THREE.Quaternion();

  for (let i = 0; i <= sampleCount; i++) {
    const t = (i / sampleCount) * duration;
    const normT = t / duration;
    const phase = normT * Math.PI * 2;
    times.push(t);

    const mx = anim.moveX.enabled ? Math.sin(phase * anim.moveX.frequency) * anim.moveX.amplitude : 0;
    const my = anim.moveY.enabled ? Math.sin(phase * anim.moveY.frequency) * anim.moveY.amplitude : 0;
    const mz = anim.moveZ.enabled ? Math.sin(phase * anim.moveZ.frequency) * anim.moveZ.amplitude : 0;
    rootPosValues.push(mx, my, mz);

    const turntableY = anim.turntableEnabled ? normT * Math.PI * 2 * anim.turntableRevolutions : 0;
    const rx = anim.rotX.enabled
      ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotX.frequency) * anim.rotX.amplitude)
      : 0;
    const ry =
      turntableY +
      (anim.rotY.enabled
        ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotY.frequency) * anim.rotY.amplitude)
        : 0);
    const rz = anim.rotZ.enabled
      ? THREE.MathUtils.degToRad(Math.sin(phase * anim.rotZ.frequency) * anim.rotZ.amplitude)
      : 0;

    euler.set(rx, ry, rz, 'YXZ');
    quat.setFromEuler(euler);
    rootQuatValues.push(quat.x, quat.y, quat.z, quat.w);
  }

  const tracks: THREE.KeyframeTrack[] = [];
  if (anim.moveX.enabled || anim.moveY.enabled || anim.moveZ.enabled) {
    tracks.push(new THREE.VectorKeyframeTrack(`${root.name}.position`, times, rootPosValues));
  }
  if (anim.turntableEnabled || anim.rotX.enabled || anim.rotY.enabled || anim.rotZ.enabled) {
    tracks.push(new THREE.QuaternionKeyframeTrack(`${root.name}.quaternion`, times, rootQuatValues));
  }

  if (anim.explodeEnabled) {
    root.traverse((child) => {
      if (
        child instanceof THREE.Mesh &&
        child.userData.basePosition instanceof THREE.Vector3 &&
        child.userData.explodeDir instanceof THREE.Vector3
      ) {
        const basePos = child.userData.basePosition as THREE.Vector3;
        const dir = child.userData.explodeDir as THREE.Vector3;
        const vals: number[] = [];
        for (let i = 0; i <= sampleCount; i++) {
          const normT = i / sampleCount;
          const factor = evaluateExplodeFactor(normT, true, anim.explodeAmount);
          vals.push(
            basePos.x + dir.x * factor,
            basePos.y + dir.y * factor,
            basePos.z + dir.z * factor,
          );
        }
        tracks.push(new THREE.VectorKeyframeTrack(`${child.name}.position`, times, vals));
      }
    });
  }

  if (tracks.length === 0) return null;
  return new THREE.AnimationClip('DrawingAnimation', duration, tracks);
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

export async function exportGroupToGlb(
  rootGroup: THREE.Group,
  animConfig: AnimationConfig,
  includeAnimation: boolean,
  fileNameBase: string,
): Promise<{ byteLength: number; fileName: string; hasAnimation: boolean }> {
  // Temporarily ensure unique names & reset live transforms before cloning for clean export
  const savedPos = rootGroup.position.clone();
  const savedQuat = rootGroup.quaternion.clone();
  const savedChildPos = new Map<string, THREE.Vector3>();
  const savedVis = new Map<string, boolean>();
  const savedDrawRanges = new Map<string, { start: number; count: number }>();

  rootGroup.position.set(0, 0, 0);
  rootGroup.quaternion.identity();
  rootGroup.name = rootGroup.name || 'DrawingModelRoot';

  let meshCounter = 0;
  rootGroup.traverse((obj) => {
    savedVis.set(obj.uuid, obj.visible);
    obj.visible = true;
    if (obj instanceof THREE.Mesh) {
      if (!obj.name) obj.name = `Mesh_${meshCounter++}`;
      if (obj.geometry && typeof obj.geometry.drawRange === 'object') {
        savedDrawRanges.set(obj.uuid, { ...obj.geometry.drawRange });
        obj.geometry.setDrawRange(0, Infinity);
      }
      if (obj.userData.basePosition instanceof THREE.Vector3) {
        savedChildPos.set(obj.uuid, obj.position.clone());
        obj.position.copy(obj.userData.basePosition);
      }
    }
  });

  const clip = includeAnimation ? buildExportAnimationClip(rootGroup, animConfig) : null;
  const exporter = new GLTFExporter();

  const arrayBuffer = await new Promise<ArrayBuffer>((resolve, reject) => {
    exporter.parse(
      rootGroup,
      (result) => {
        if (result instanceof ArrayBuffer) {
          resolve(result);
        } else {
          reject(new Error('Format ekspor GLB tidak menghasilkan buffer biner.'));
        }
      },
      (err) => {
        reject(err instanceof Error ? err : new Error('Gagal mengekspor aset GLB.'));
      },
      {
        binary: true,
        animations: clip ? [clip] : [],
      },
    );
  });

  // Restore live pose, visibility, and routing drawRange
  rootGroup.position.copy(savedPos);
  rootGroup.quaternion.copy(savedQuat);
  rootGroup.traverse((obj) => {
    const prevVis = savedVis.get(obj.uuid);
    if (prevVis !== undefined) obj.visible = prevVis;
    const prev = savedChildPos.get(obj.uuid);
    if (prev) obj.position.copy(prev);
    const dr = savedDrawRanges.get(obj.uuid);
    if (dr && obj instanceof THREE.Mesh && obj.geometry) {
      obj.geometry.setDrawRange(dr.start, dr.count);
    }
  });

  const safeBase = fileNameBase.replace(/\.[^.]+$/, '').replace(/[^a-zA-Z0-9_-]+/g, '_') || 'model_3d';
  const fileName = `${safeBase}.glb`;
  const blob = new Blob([arrayBuffer], { type: 'model/gltf-binary' });
  triggerBlobDownload(blob, fileName);

  return {
    byteLength: arrayBuffer.byteLength,
    fileName,
    hasAnimation: Boolean(clip),
  };
}

export interface SupportedVideoFormat {
  mimeType: string;
  extension: 'mp4' | 'webm';
  label: string;
}

export function detectVideoMimeType(preferred: 'auto' | 'webm' | 'mp4'): SupportedVideoFormat {
  const candidates: Array<SupportedVideoFormat> =
    preferred === 'mp4'
      ? [
          { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4', label: 'MP4 (H.264)' },
          { mimeType: 'video/mp4', extension: 'mp4', label: 'MP4' },
          { mimeType: 'video/webm;codecs=vp9', extension: 'webm', label: 'WebM (VP9 fallback)' },
          { mimeType: 'video/webm', extension: 'webm', label: 'WebM' },
        ]
      : preferred === 'webm'
        ? [
            { mimeType: 'video/webm;codecs=vp9', extension: 'webm', label: 'WebM (VP9)' },
            { mimeType: 'video/webm;codecs=vp8', extension: 'webm', label: 'WebM (VP8)' },
            { mimeType: 'video/webm', extension: 'webm', label: 'WebM' },
          ]
        : [
            { mimeType: 'video/mp4;codecs=avc1.42E01E', extension: 'mp4', label: 'MP4 (H.264)' },
            { mimeType: 'video/webm;codecs=vp9', extension: 'webm', label: 'WebM (VP9)' },
            { mimeType: 'video/webm;codecs=vp8', extension: 'webm', label: 'WebM (VP8)' },
            { mimeType: 'video/webm', extension: 'webm', label: 'WebM' },
          ];

  if (typeof MediaRecorder !== 'undefined' && typeof MediaRecorder.isTypeSupported === 'function') {
    for (const c of candidates) {
      if (MediaRecorder.isTypeSupported(c.mimeType)) {
        return c;
      }
    }
  }
  return { mimeType: 'video/webm', extension: 'webm', label: 'WebM' };
}
