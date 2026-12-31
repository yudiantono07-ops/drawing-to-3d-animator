import * as THREE from 'three';
import type {
  DrawingInput,
  DrawingTo3DPipelineService,
  GeneratedPartMeta,
  PipelineOptions,
  PipelineProgress,
  PipelineResult,
  WorkerReliefPart,
  WorkerReliefRequest,
  WorkerReliefResponse,
} from './types';

function decodeImageToRgba(
  dataUrl: string,
  maxRes: number,
): Promise<{ rgba: ArrayBuffer; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      const aspect = img.width / Math.max(1, img.height);
      let w = maxRes;
      let h = Math.round(maxRes / aspect);
      if (h > maxRes) {
        h = maxRes;
        w = Math.round(maxRes * aspect);
      }
      w = Math.max(16, Math.min(180, w));
      h = Math.max(16, Math.min(180, h));

      const canvas = document.createElement('canvas');
      canvas.width = w;
      canvas.height = h;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        reject(new Error('Gagal membuat konteks kanvas 2D untuk membaca gambar.'));
        return;
      }
      ctx.clearRect(0, 0, w, h);
      ctx.drawImage(img, 0, 0, w, h);
      const imageData = ctx.getImageData(0, 0, w, h);
      resolve({ rgba: imageData.data.buffer, width: w, height: h });
    };
    img.onerror = () => reject(new Error('Gagal memuat gambar PNG/JPG.'));
    img.src = dataUrl;
  });
}

function buildGeometry(part: WorkerReliefPart): THREE.BufferGeometry {
  const geom = new THREE.BufferGeometry();
  geom.setAttribute('position', new THREE.BufferAttribute(new Float32Array(part.positions), 3));
  geom.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(part.normals), 3));
  geom.setAttribute('color', new THREE.BufferAttribute(new Float32Array(part.colors), 3));
  geom.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(part.uvs), 2));
  geom.setIndex(new THREE.BufferAttribute(new Uint32Array(part.indices), 1));
  return geom;
}

/**
 * Local PNG/JPG-to-3D Relief pipeline backed by a dedicated Web Worker
 * so pixel analysis and triangulation never block the React UI thread.
 */
export class LocalRasterReliefService implements DrawingTo3DPipelineService {
  readonly id = 'local-raster-relief';
  readonly name = 'Local Raster Relief (Web Worker)';
  readonly description = 'Mengubah gambar PNG/JPG/WEBP/PDF menjadi relief 3D solid & pelat dasar di thread Web Worker.';
  readonly supportedFormats = ['png', 'jpg', 'webp', 'pdf'] as const;
  readonly executionMode = 'worker' as const;

  canHandle(input: DrawingInput): boolean {
    return (
      input.format === 'png' ||
      input.format === 'jpg' ||
      input.format === 'webp' ||
      input.format === 'pdf'
    );
  }

  async generate(
    input: DrawingInput,
    options: PipelineOptions,
    onProgress?: (progress: PipelineProgress) => void,
    signal?: AbortSignal,
  ): Promise<PipelineResult> {
    if (!input.dataUrl) {
      throw new Error('Data gambar PNG/JPG tidak tersedia.');
    }

    onProgress?.({ stage: 'Membaca piksel gambar', percent: 5 });
    const { rgba, width, height } = await decodeImageToRgba(input.dataUrl, options.resolution);

    if (signal?.aborted) throw new Error('Proses dibatalkan.');

    const workerResult = await new Promise<Extract<WorkerReliefResponse, { type: 'done' }>>(
      (resolve, reject) => {
        const worker = new Worker(new URL('./relief.worker.ts', import.meta.url), {
          type: 'module',
        });

        const cleanup = () => {
          worker.terminate();
          signal?.removeEventListener('abort', onAbort);
        };

        const onAbort = () => {
          cleanup();
          reject(new Error('Proses dibatalkan.'));
        };

        signal?.addEventListener('abort', onAbort, { once: true });

        worker.onmessage = (event: MessageEvent<WorkerReliefResponse>) => {
          const msg = event.data;
          if (msg.type === 'progress') {
            onProgress?.({ stage: msg.stage, percent: msg.percent });
          } else if (msg.type === 'done') {
            cleanup();
            resolve(msg);
          } else if (msg.type === 'error') {
            cleanup();
            reject(new Error(msg.message));
          }
        };

        worker.onerror = (err) => {
          cleanup();
          reject(new Error(err.message || 'Kesalahan pada Web Worker relief.'));
        };

        const req: WorkerReliefRequest = {
          rgba,
          width,
          height,
          depth: options.depth,
          reliefHeight: options.reliefHeight,
          threshold: options.threshold,
          invert: options.invert,
          solidBase: options.solidBase,
        };
        worker.postMessage(req, [rgba]);
      },
    );

    const group = new THREE.Group();
    group.name = 'RasterReliefRoot';

    const reliefGeom = buildGeometry(workerResult.relief);
    const reliefMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.42,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });
    const reliefMesh = new THREE.Mesh(reliefGeom, reliefMat);
    reliefMesh.name = 'ReliefSurface';
    reliefMesh.castShadow = true;
    reliefMesh.receiveShadow = true;

    const parts: GeneratedPartMeta[] = [];

    group.add(reliefMesh);

    let baseMesh: THREE.Mesh | null = null;
    if (workerResult.base) {
      const baseGeom = buildGeometry(workerResult.base);
      const baseMat = new THREE.MeshStandardMaterial({
        color: new THREE.Color('#2A313D'),
        roughness: 0.65,
        metalness: 0.35,
      });
      baseMesh = new THREE.Mesh(baseGeom, baseMat);
      baseMesh.name = 'BasePlate';
      baseMesh.castShadow = true;
      baseMesh.receiveShadow = true;
      group.add(baseMesh);
    }

    // Center X/Z and sit flush on Y = 0
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    const center = box.getCenter(new THREE.Vector3());
    const minY = box.min.y;
    const offset = new THREE.Vector3(-center.x, -minY, -center.z);

    reliefGeom.translate(offset.x, offset.y, offset.z);
    reliefGeom.computeBoundingBox();
    reliefGeom.computeBoundingSphere();

    const reliefExplode = new THREE.Vector3(0, 0.15, 0.9 * options.explodeSpacing);
    reliefMesh.userData = {
      partId: 'relief_surface',
      layerIndex: 1,
      origColor: '#ffffff',
      useVertexColors: true,
      origRoughness: reliefMat.roughness,
      origMetalness: reliefMat.metalness,
      origOpacity: 1,
      basePosition: reliefMesh.position.clone(),
      explodeDir: reliefExplode,
    };
    parts.push({
      id: 'relief_surface',
      name: 'Permukaan Relief',
      layerIndex: 1,
      color: '#60A5FA',
      explodeDir: [reliefExplode.x, reliefExplode.y, reliefExplode.z],
    });

    if (baseMesh) {
      baseMesh.geometry.translate(offset.x, offset.y, offset.z);
      baseMesh.geometry.computeBoundingBox();
      baseMesh.geometry.computeBoundingSphere();

      const baseExplode = new THREE.Vector3(0, -0.05, -0.9 * options.explodeSpacing);
      baseMesh.userData = {
        partId: 'base_plate',
        layerIndex: 0,
        origColor: '#2A313D',
        origRoughness: 0.65,
        origMetalness: 0.35,
        origOpacity: 1,
        basePosition: baseMesh.position.clone(),
        explodeDir: baseExplode,
      };
      parts.push({
        id: 'base_plate',
        name: 'Pelat Dasar',
        layerIndex: 0,
        color: '#2A313D',
        explodeDir: [baseExplode.x, baseExplode.y, baseExplode.z],
      });
    }

    onProgress?.({ stage: 'Model relief 3D siap', percent: 100 });

    return {
      group,
      parts,
      sourceName: input.fileName,
      format: input.format,
      adapterId: this.id,
      adapterName: this.name,
      vertexCount: workerResult.vertexCount,
      triangleCount: workerResult.triangleCount,
      warnings: [],
    };
  }
}
