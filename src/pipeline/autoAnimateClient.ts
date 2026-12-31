import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { CameraKeyframe } from '../engine/animationTypes';
import type {
  AutoJobSnapshot,
  DrawingInput,
  GeneratedPartMeta,
  PipelineOptions,
  PipelineResult,
} from './types';

function delay(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new Error('Proses dibatalkan.'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export async function runAutoAnimateJob(
  input: DrawingInput,
  options: PipelineOptions,
  onUpdate: (snapshot: AutoJobSnapshot) => void,
  signal?: AbortSignal,
): Promise<AutoJobSnapshot> {
  const submitRes = await fetch('/api/auto-animate', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      fileName: input.fileName,
      format: input.format,
      mimeType: input.mimeType,
      dataUrl: input.dataUrl,
      textContent: input.textContent,
      pageNumber: input.pdfSelectedPage || 1,
      options: {
        depth: options.depth,
        bevelSize: options.bevelSize,
        reliefHeight: options.reliefHeight,
        resolution: options.resolution,
        threshold: options.threshold,
        invert: options.invert,
      },
    }),
  });

  if (!submitRes.ok) {
    let msg = `Gagal memulai job otomatis (status ${submitRes.status}).`;
    try {
      const err = (await submitRes.json()) as { message?: string };
      if (err.message) msg = err.message;
    } catch {
      // Keep fallback message
    }
    throw new Error(msg);
  }

  let snapshot = (await submitRes.json()) as AutoJobSnapshot;
  onUpdate(snapshot);

  const startedAt = Date.now();
  while (snapshot.status !== 'ready' && snapshot.status !== 'error') {
    if (signal?.aborted) throw new Error('Proses dibatalkan.');
    if (Date.now() - startedAt > 90_000) {
      throw new Error('Polling job otomatis melewati batas waktu.');
    }
    await delay(280, signal);

    const pollRes = await fetch(`/api/auto-animate/${encodeURIComponent(snapshot.jobId)}`, {
      signal,
    });
    if (!pollRes.ok) {
      throw new Error('Gagal memeriksa status job otomatis.');
    }
    snapshot = (await pollRes.json()) as AutoJobSnapshot;
    onUpdate(snapshot);
  }

  if (snapshot.status === 'error') {
    throw new Error(snapshot.error || 'Terjadi kesalahan pada job otomatis.');
  }

  return snapshot;
}

export async function loadRemoteGlbFromUrl(
  glbUrl: string,
  input: DrawingInput,
  signal?: AbortSignal,
): Promise<PipelineResult> {
  const res = await fetch(glbUrl, { signal });
  if (!res.ok) {
    throw new Error('Gagal mengunduh model GLB dari job server.');
  }
  const glbBuffer = await res.arrayBuffer();

  const loader = new GLTFLoader();
  const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
    loader.parse(glbBuffer, '', resolve, reject);
  });

  const model = gltf.scene;
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  const maxDim = Math.max(size.x, size.y, size.z, 0.001);
  model.scale.setScalar(3.2 / maxDim);
  model.updateMatrixWorld(true);

  const scaledBox = new THREE.Box3().setFromObject(model);
  const center = scaledBox.getCenter(new THREE.Vector3());
  model.position.set(-center.x, -scaledBox.min.y, -center.z);

  const parts: GeneratedPartMeta[] = [];
  let vertexCount = 0;
  let triangleCount = 0;
  let idx = 0;

  model.traverse((child) => {
    if (child instanceof THREE.Mesh) {
      child.castShadow = true;
      child.receiveShadow = true;
      const pos = child.geometry.attributes.position;
      if (pos) vertexCount += pos.count;
      triangleCount += child.geometry.index
        ? child.geometry.index.count / 3
        : (pos?.count ?? 0) / 3;

      const dir = new THREE.Vector3(0, idx * 0.2, (idx % 2 === 0 ? 1 : -1) * 0.55);
      const stdMat = child.material as THREE.MeshStandardMaterial;
      const hex = stdMat?.color ? `#${stdMat.color.getHexString()}` : '#94A3B8';
      child.userData = {
        partId: `auto_glb_${idx}`,
        layerIndex: idx,
        origColor: hex,
        origRoughness: stdMat?.roughness ?? 0.5,
        origMetalness: stdMat?.metalness ?? 0.2,
        origOpacity: stdMat?.opacity ?? 1,
        basePosition: child.position.clone(),
        explodeDir: dir,
      };
      parts.push({
        id: `auto_glb_${idx}`,
        name: child.name || `Bagian ${idx + 1}`,
        layerIndex: idx,
        color: hex,
        explodeDir: [dir.x, dir.y, dir.z],
      });
      idx++;
    }
  });

  return {
    group: model,
    parts,
    sourceName: input.fileName,
    format: input.format,
    adapterId: 'auto-animate-api',
    adapterName: 'Auto Image-to-3D API',
    vertexCount,
    triangleCount: Math.round(triangleCount),
    warnings: [],
    remoteGlbBuffer: glbBuffer,
  };
}

/**
 * Generates smooth cinematic camera orbit keyframes for Auto Mode playback.
 */
export function buildAutoCameraOrbitKeyframes(duration: number): CameraKeyframe[] {
  const d = Math.max(2, duration);
  return [
    {
      id: 'auto_kf_0',
      time: 0,
      label: 'Hero',
      position: [4.5, 3.1, 5.1],
      target: [0, 1.35, 0],
    },
    {
      id: 'auto_kf_1',
      time: Number((d * 0.35).toFixed(2)),
      label: 'Samping',
      position: [5.4, 2.2, 2.4],
      target: [0, 1.35, 0],
    },
    {
      id: 'auto_kf_2',
      time: Number((d * 0.68).toFixed(2)),
      label: 'Elevasi',
      position: [-4.2, 3.8, 4.0],
      target: [0, 1.35, 0],
    },
    {
      id: 'auto_kf_3',
      time: d,
      label: 'Kembali',
      position: [4.5, 3.1, 5.1],
      target: [0, 1.35, 0],
    },
  ];
}
