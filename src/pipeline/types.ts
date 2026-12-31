import type * as THREE from 'three';

export type DrawingFormat = 'svg' | 'png' | 'jpg' | 'webp' | 'dxf' | 'pdf';

export interface DrawingInput {
  id: string;
  fileName: string;
  format: DrawingFormat;
  mimeType: string;
  textContent?: string;
  dataUrl?: string;
  fileSize?: number;
  /** PDF-specific metadata when uploaded as PDF */
  pdfPageCount?: number;
  pdfSelectedPage?: number;
  pdfBytes?: ArrayBuffer;
}

export interface PipelineOptions {
  /** Extrusion thickness for vector SVG/DXF or base slab thickness for raster */
  depth: number;
  /** Bevel radius / thickness for vector extrusion */
  bevelSize: number;
  /** Relief height multiplier for raster PNG/JPG/WEBP/PDF images */
  reliefHeight: number;
  /** Grid resolution for raster relief worker (e.g. 64 - 160) */
  resolution: number;
  /** Luminance/alpha threshold for raster silhouette mode (0 - 1) */
  threshold: number;
  /** Invert heightmap luminance for raster images */
  invert: boolean;
  /** Build solid back slab for raster images */
  solidBase: boolean;
  /** Spacing factor for automatic layer explosion vectors */
  explodeSpacing: number;
}

export const DEFAULT_PIPELINE_OPTIONS: PipelineOptions = {
  depth: 0.45,
  bevelSize: 0.04,
  reliefHeight: 0.65,
  resolution: 112,
  threshold: 0.08,
  invert: false,
  solidBase: true,
  explodeSpacing: 1.0,
};

export interface PipelineProgress {
  stage: string;
  percent: number;
}

export interface GeneratedPartMeta {
  id: string;
  name: string;
  layerIndex: number;
  color: string;
  explodeDir: [number, number, number];
}

export interface PipelineResult {
  group: THREE.Group;
  parts: GeneratedPartMeta[];
  sourceName: string;
  format: DrawingFormat;
  adapterId: string;
  adapterName: string;
  vertexCount: number;
  triangleCount: number;
  warnings: string[];
  /** Optional raw GLB ArrayBuffer when provided by a remote API */
  remoteGlbBuffer?: ArrayBuffer;
}

export interface DrawingTo3DPipelineService {
  readonly id: string;
  readonly name: string;
  readonly description: string;
  readonly supportedFormats: ReadonlyArray<DrawingFormat>;
  readonly executionMode: 'worker' | 'async-local' | 'remote-api';
  canHandle(input: DrawingInput): boolean;
  generate(
    input: DrawingInput,
    options: PipelineOptions,
    onProgress?: (progress: PipelineProgress) => void,
    signal?: AbortSignal,
  ): Promise<PipelineResult>;
}

export interface RemoteProviderStatus {
  configured: boolean;
  provider: string;
  endpointConfigured: boolean;
  videoConfigured?: boolean;
  videoProvider?: string;
  message: string;
}

export type AutoJobStatus =
  | 'queued'
  | 'parsing_pdf'
  | 'generating_3d'
  | 'rigging_motion'
  | 'ready'
  | 'error';

export interface AutoJobSnapshot {
  jobId: string;
  status: AutoJobStatus;
  progress: number;
  stageLabel: string;
  mode: 'external_api' | 'local_fallback';
  message?: string;
  error?: string;
  glbUrl?: string | null;
  mp4Url?: string | null;
  recommendedAnimation?: {
    turntableEnabled: boolean;
    explodeEnabled: boolean;
    cameraOrbit: boolean;
    duration: number;
  };
  createdAt: number;
  updatedAt: number;
}

export interface WorkerReliefRequest {
  rgba: ArrayBuffer;
  width: number;
  height: number;
  depth: number;
  reliefHeight: number;
  threshold: number;
  invert: boolean;
  solidBase: boolean;
}

export interface WorkerReliefPart {
  positions: ArrayBuffer;
  normals: ArrayBuffer;
  colors: ArrayBuffer;
  uvs: ArrayBuffer;
  indices: ArrayBuffer;
}

export type WorkerReliefResponse =
  | { type: 'progress'; stage: string; percent: number }
  | {
      type: 'done';
      relief: WorkerReliefPart;
      base: WorkerReliefPart | null;
      vertexCount: number;
      triangleCount: number;
    }
  | { type: 'error'; message: string };
