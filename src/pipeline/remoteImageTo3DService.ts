import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type {
  DrawingInput,
  DrawingTo3DPipelineService,
  GeneratedPartMeta,
  PipelineOptions,
  PipelineProgress,
  PipelineResult,
  RemoteProviderStatus,
} from './types';

/**
 * Pluggable external Image-to-3D API adapter.
 * Routes all requests through the backend proxy `/api/image-to-3d`
 * so provider credentials never touch the browser.
 */
export class RemoteImageTo3DService implements DrawingTo3DPipelineService {
  readonly id = 'remote-image-to-3d';
  readonly name = 'Image-to-3D API (Server Proxy)';
  readonly description = 'Adapter modular untuk API eksternal Image-to-3D (endpoint proxy /api/image-to-3d).';
  readonly supportedFormats = ['png', 'jpg', 'webp', 'pdf', 'svg'] as const;
  readonly executionMode = 'remote-api' as const;

  canHandle(input: DrawingInput): boolean {
    return (
      input.format === 'png' ||
      input.format === 'jpg' ||
      input.format === 'webp' ||
      input.format === 'pdf' ||
      input.format === 'svg'
    );
  }

  async checkStatus(signal?: AbortSignal): Promise<RemoteProviderStatus> {
    try {
      const res = await fetch('/api/image-to-3d/status', { signal });
      if (!res.ok) {
        return {
          configured: false,
          provider: 'none',
          endpointConfigured: false,
          message: 'Endpoint server /api/image-to-3d tidak merespons.',
        };
      }
      return (await res.json()) as RemoteProviderStatus;
    } catch {
      return {
        configured: false,
        provider: 'none',
        endpointConfigured: false,
        message: 'Tidak dapat menghubungi server proxy /api/image-to-3d.',
      };
    }
  }

  async generate(
    input: DrawingInput,
    options: PipelineOptions,
    onProgress?: (progress: PipelineProgress) => void,
    signal?: AbortSignal,
  ): Promise<PipelineResult> {
    onProgress?.({ stage: 'Mengirim gambar ke adapter API', percent: 15 });

    const response = await fetch('/api/image-to-3d', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      signal,
      body: JSON.stringify({
        fileName: input.fileName,
        format: input.format,
        mimeType: input.mimeType,
        dataUrl: input.dataUrl,
        textContent: input.textContent,
        options: {
          depth: options.depth,
          reliefHeight: options.reliefHeight,
          resolution: options.resolution,
        },
      }),
    });

    const contentType = response.headers.get('content-type') || '';
    if (!response.ok) {
      let message = `API mengembalikan status ${response.status}.`;
      try {
        const errJson = (await response.json()) as { error?: string; message?: string };
        message = errJson.message || errJson.error || message;
      } catch {
        // Keep fallback message
      }
      throw new Error(message);
    }

    onProgress?.({ stage: 'Mengunduh & mengurai aset GLB', percent: 70 });

    let glbBuffer: ArrayBuffer;
    if (contentType.includes('model/gltf-binary') || contentType.includes('octet-stream')) {
      glbBuffer = await response.arrayBuffer();
    } else {
      const json = (await response.json()) as { glbBase64?: string; message?: string };
      if (!json.glbBase64) {
        throw new Error(json.message || 'Respons API tidak memuat data GLB.');
      }
      const binary = atob(json.glbBase64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      glbBuffer = bytes.buffer;
    }

    const loader = new GLTFLoader();
    const gltf = await new Promise<{ scene: THREE.Group }>((resolve, reject) => {
      loader.parse(glbBuffer, '', resolve, reject);
    });

    const model = gltf.scene;
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z, 0.001);
    const scale = 3.2 / maxDim;
    model.scale.setScalar(scale);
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

        const dir = new THREE.Vector3(0, idx * 0.25, (idx % 2 === 0 ? 1 : -1) * 0.6);
        const stdMat = child.material as THREE.MeshStandardMaterial;
        const hex = stdMat?.color ? `#${stdMat.color.getHexString()}` : '#94A3B8';
        child.userData = {
          partId: `remote_${idx}`,
          layerIndex: idx,
          origColor: hex,
          origRoughness: stdMat?.roughness ?? 0.5,
          origMetalness: stdMat?.metalness ?? 0.2,
          origOpacity: stdMat?.opacity ?? 1,
          basePosition: child.position.clone(),
          explodeDir: dir,
        };
        parts.push({
          id: `remote_${idx}`,
          name: child.name || `Mesh ${idx + 1}`,
          layerIndex: idx,
          color: hex,
          explodeDir: [dir.x, dir.y, dir.z],
        });
        idx++;
      }
    });

    onProgress?.({ stage: 'Aset 3D dari API siap', percent: 100 });

    return {
      group: model,
      parts,
      sourceName: input.fileName,
      format: input.format,
      adapterId: this.id,
      adapterName: this.name,
      vertexCount,
      triangleCount: Math.round(triangleCount),
      warnings: [],
      remoteGlbBuffer: glbBuffer,
    };
  }
}
