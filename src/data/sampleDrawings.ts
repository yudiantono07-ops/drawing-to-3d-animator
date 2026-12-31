import type { DrawingInput } from '../pipeline/types';

export interface SampleDrawing extends DrawingInput {
  label: string;
  subtitle: string;
}

const GEAR_ASSEMBLY_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <!-- Pelat dudukan luar -->
  <path id="OuterHousing" fill="#334155" d="M120,16 C177.4,16 224,62.6 224,120 C224,177.4 177.4,224 120,224 C62.6,224 16,177.4 16,120 C16,62.6 62.6,16 120,16 Z M120,44 C78,44 44,78 44,120 C44,162 78,196 120,196 C162,196 196,162 196,120 C196,78 162,44 120,44 Z"/>
  <!-- Cincin transmisi -->
  <path id="CarrierRing" fill="#475569" d="M120,48 C159.8,48 192,80.2 192,120 C192,159.8 159.8,192 120,192 C80.2,192 48,159.8 48,120 C48,80.2 80.2,48 120,48 Z M120,76 C95.7,76 76,95.7 76,120 C76,144.3 95.7,164 120,164 C144.3,164 164,144.3 164,120 C164,95.7 144.3,76 120,76 Z"/>
  <!-- Empat baut sudut -->
  <circle id="BoltNE" fill="#94A3B8" cx="182" cy="58" r="10"/>
  <circle id="BoltNW" fill="#94A3B8" cx="58" cy="58" r="10"/>
  <circle id="BoltSE" fill="#94A3B8" cx="182" cy="182" r="10"/>
  <circle id="BoltSW" fill="#94A3B8" cx="58" cy="182" r="10"/>
  <!-- Roda gigi utama -->
  <path id="MainGear" fill="#3B82F6" d="M120,60 L132,60 L135,76 L149,82 L162,72 L171,81 L161,94 L167,108 L183,111 L183,129 L167,132 L161,146 L171,159 L162,168 L149,158 L135,164 L132,180 L108,180 L105,164 L91,158 L78,168 L69,159 L79,146 L73,132 L57,129 L57,111 L73,108 L79,94 L69,81 L78,72 L91,82 L105,76 L108,60 Z M120,96 C106.7,96 96,106.7 96,120 C96,133.3 106.7,144 120,144 C133.3,144 144,133.3 144,120 C144,106.7 133.3,96 120,96 Z"/>
  <!-- Poros tengah kuningan -->
  <circle id="CenterHub" fill="#CBD5E1" cx="120" cy="120" r="24"/>
  <path id="ShaftKey" fill="#1E293B" d="M114,108 L126,108 L126,114 L132,114 L132,126 L126,126 L126,132 L114,132 L114,126 L108,126 L108,114 L114,114 Z"/>
</svg>`;

const FACADE_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 260 200">
  <rect id="PlinthBase" fill="#334155" x="18" y="164" width="224" height="20" rx="2"/>
  <rect id="MainVolume" fill="#64748B" x="34" y="64" width="192" height="100"/>
  <rect id="LeftWing" fill="#475569" x="34" y="40" width="54" height="124"/>
  <rect id="RightCanopy" fill="#3B82F6" x="120" y="34" width="112" height="32"/>
  <rect id="UpperGlass" fill="#93C5FD" x="100" y="78" width="110" height="32"/>
  <rect id="LowerGlass" fill="#93C5FD" x="100" y="120" width="70" height="44"/>
  <rect id="DoorFrame" fill="#1E293B" x="182" y="120" width="28" height="44"/>
  <rect id="ColumnA" fill="#CBD5E1" x="132" y="66" width="8" height="98"/>
  <rect id="ColumnB" fill="#CBD5E1" x="196" y="66" width="8" height="98"/>
  <rect id="WindowTower1" fill="#BFDBFE" x="48" y="54" width="26" height="20"/>
  <rect id="WindowTower2" fill="#BFDBFE" x="48" y="84" width="26" height="20"/>
  <rect id="WindowTower3" fill="#BFDBFE" x="48" y="114" width="26" height="20"/>
</svg>`;

const COMPASS_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 240 240">
  <circle id="RingOuter" fill="#1E293B" cx="120" cy="120" r="102"/>
  <circle id="RingTrack" fill="#475569" cx="120" cy="120" r="88"/>
  <circle id="DialFace" fill="#334155" cx="120" cy="120" r="76"/>
  <polygon id="StarMinor" fill="#94A3B8" points="120,48 134,106 192,120 134,134 120,192 106,134 48,120 106,106"/>
  <polygon id="StarDiagonal" fill="#64748B" points="72,72 120,104 168,72 136,120 168,168 120,136 72,168 104,120"/>
  <polygon id="NeedleNorth" fill="#3B82F6" points="120,24 136,120 120,108 104,120"/>
  <polygon id="NeedleSouth" fill="#CBD5E1" points="120,216 104,120 120,132 136,120"/>
  <circle id="CenterPin" fill="#E2E8F0" cx="120" cy="120" r="14"/>
</svg>`;

const FLANGE_DXF = `0
SECTION
2
HEADER
0
ENDSEC
0
SECTION
2
ENTITIES
0
CIRCLE
8
BASE
62
8
10
0
20
0
40
58
0
CIRCLE
8
RING
62
5
10
0
20
0
40
34
0
CIRCLE
8
BORE
62
7
10
0
20
0
40
16
0
CIRCLE
8
BOLT
62
4
10
44
20
0
40
6
0
CIRCLE
8
BOLT
62
4
10
-44
20
0
40
6
0
CIRCLE
8
BOLT
62
4
10
0
20
44
40
6
0
CIRCLE
8
BOLT
62
4
10
0
20
-44
40
6
0
LWPOLYLINE
8
FLANGE
62
3
70
1
10
-68
20
-12
10
68
20
-12
10
68
20
12
10
-68
20
12
0
LWPOLYLINE
8
FLANGE
62
3
70
1
10
-12
20
-68
10
12
20
-68
10
12
20
68
10
-12
20
68
0
ENDSEC
0
EOF`;

export function createSampleRasterDataUrl(): string {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#0F172A';
  ctx.fillRect(0, 0, size, size);

  // Subtle concentric architectural relief pattern
  const rad = ctx.createRadialGradient(size / 2, size / 2, 12, size / 2, size / 2, 118);
  rad.addColorStop(0, '#FFFFFF');
  rad.addColorStop(0.32, '#93C5FD');
  rad.addColorStop(0.65, '#3B82F6');
  rad.addColorStop(1, '#1E293B');
  ctx.fillStyle = rad;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 108, 0, Math.PI * 2);
  ctx.fill();

  // Carved terraced rings
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 10;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 74, 0, Math.PI * 2);
  ctx.stroke();

  ctx.strokeStyle = '#E2E8F0';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 52, 0, Math.PI * 2);
  ctx.stroke();

  // Crisp cross ribs
  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(size / 2 - 12, 34, 24, size - 68);
  ctx.fillRect(34, size / 2 - 12, size - 68, 24);

  ctx.fillStyle = '#1D4ED8';
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 24, 0, Math.PI * 2);
  ctx.fill();

  return canvas.toDataURL('image/png');
}

export const SAMPLE_DRAWINGS: SampleDrawing[] = [
  {
    id: 'sample-gear',
    label: 'Roda Gigi',
    subtitle: 'SVG · Multi-lapis',
    fileName: 'roda_gigi_presisi.svg',
    format: 'svg',
    mimeType: 'image/svg+xml',
    textContent: GEAR_ASSEMBLY_SVG,
  },
  {
    id: 'sample-facade',
    label: 'Fasad Modern',
    subtitle: 'SVG · Arsitektur',
    fileName: 'fasad_modern.svg',
    format: 'svg',
    mimeType: 'image/svg+xml',
    textContent: FACADE_SVG,
  },
  {
    id: 'sample-compass',
    label: 'Kompas',
    subtitle: 'SVG · Geometris',
    fileName: 'kompas_geometris.svg',
    format: 'svg',
    mimeType: 'image/svg+xml',
    textContent: COMPASS_SVG,
  },
  {
    id: 'sample-flange-dxf',
    label: 'Flensa CAD',
    subtitle: 'DXF · Adapter',
    fileName: 'flensa_baut.dxf',
    format: 'dxf',
    mimeType: 'application/dxf',
    textContent: FLANGE_DXF,
  },
  {
    id: 'sample-relief-png',
    label: 'Relief PNG',
    subtitle: 'PNG · Web Worker',
    fileName: 'relief_kubah.png',
    format: 'png',
    mimeType: 'image/png',
  },
  {
    id: 'sample-harness',
    label: 'Wire Harness',
    subtitle: 'PDF/PNG · 3D Harness',
    fileName: 'LS15E01155P1-002_harness.png',
    format: 'png',
    mimeType: 'image/png',
  },
];

export function createSampleHarnessDrawingDataUrl(): string {
  const w = 320;
  const h = 180;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';

  ctx.fillStyle = '#F8FAFC';
  ctx.fillRect(0, 0, w, h);

  // Subtle blueprint frame
  ctx.strokeStyle = '#CBD5E1';
  ctx.lineWidth = 2;
  ctx.strokeRect(8, 8, w - 16, h - 16);

  // Main horizontal trunk
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(30, 92);
  ctx.lineTo(290, 92);
  ctx.stroke();

  // Branches
  const branches = [
    { x: 85, y: 36, c: '#2563EB', label: 'CN-01' },
    { x: 112, y: 146, c: '#D97706', label: 'CN-02' },
    { x: 165, y: 32, c: '#059669', label: 'CN-03' },
    { x: 192, y: 148, c: '#DC2626', label: 'CN-04' },
    { x: 242, y: 44, c: '#7C3AED', label: 'CN-05' },
  ];
  branches.forEach((b) => {
    ctx.strokeStyle = b.c;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(b.x - 16, 92);
    ctx.lineTo(b.x, b.y);
    ctx.stroke();
    ctx.fillStyle = '#1E293B';
    ctx.fillRect(b.x - 10, b.y - 6, 20, 12);
  });

  // Left & Right main connectors
  ctx.fillStyle = '#1E293B';
  ctx.fillRect(16, 80, 20, 24);
  ctx.fillRect(284, 80, 20, 24);

  return canvas.toDataURL('image/png');
}
