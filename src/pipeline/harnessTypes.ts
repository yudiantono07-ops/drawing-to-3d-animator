export interface HarnessTrunkSegment {
  id: string;
  label: string;
  lengthMm: number;
  colorHint?: string;
  bundleRadius?: number;
}

export interface HarnessBranch {
  id: string;
  fromNodeId: string;
  toNodeId: string;
  lengthMm: number;
  angleDeg: number;
  connectorCode?: string;
  tapingMarkersMm: number[];
  colorHint?: string;
  bundleRadius?: number;
}

export interface HarnessConnector {
  code: string;
  label: string;
  side: 'left' | 'right' | 'top' | 'bottom' | 'center';
}

export interface HarnessSpec {
  title: string;
  sourceFile: string;
  extractionMode: 'external_api' | 'heuristic_fallback';
  message?: string;
  trunkSegments: HarnessTrunkSegment[];
  branches: HarnessBranch[];
  connectors: HarnessConnector[];
}

export interface HarnessNodePoint {
  id: string;
  position: [number, number, number];
}

export interface HarnessCameraWaypoints {
  points: Array<[number, number, number]>;
  targets: Array<[number, number, number]>;
}
