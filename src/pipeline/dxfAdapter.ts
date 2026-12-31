export interface DxfPoint {
  x: number;
  y: number;
}

export interface DxfEntity {
  type: 'LINE' | 'LWPOLYLINE' | 'POLYLINE' | 'CIRCLE' | 'ARC';
  layer: string;
  colorIndex?: number;
  points: DxfPoint[];
  closed: boolean;
  radius?: number;
  center?: DxfPoint;
  startAngle?: number;
  endAngle?: number;
}

export interface DxfParseResult {
  entities: DxfEntity[];
  layers: string[];
  bounds: { minX: number; minY: number; maxX: number; maxY: number };
  svgMarkup: string;
  warnings: string[];
}

export interface DxfParserAdapter {
  readonly id: string;
  readonly name: string;
  parse(dxfText: string): DxfParseResult;
}

const ACI_PALETTE: Record<number, string> = {
  1: '#E05D5D',
  2: '#E5C05C',
  3: '#4FBC85',
  4: '#4AA8D8',
  5: '#5C82E5',
  6: '#B86BE0',
  7: '#CBD5E1',
  8: '#64748B',
  9: '#94A3B8',
};

const LAYER_FALLBACK_COLORS = [
  '#60A5FA',
  '#94A3B8',
  '#38BDF8',
  '#818CF8',
  '#34D399',
  '#FBBF24',
];

function pairGroups(text: string): Array<[number, string]> {
  const lines = text.replace(/\r\n/g, '\n').replace(/\r/g, '\n').split('\n');
  const pairs: Array<[number, string]> = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    const code = Number.parseInt(lines[i].trim(), 10);
    if (!Number.isNaN(code)) {
      pairs.push([code, lines[i + 1].trim()]);
    }
  }
  return pairs;
}

function approximateArc(
  cx: number,
  cy: number,
  r: number,
  startDeg: number,
  endDeg: number,
  segments = 24,
): DxfPoint[] {
  let start = (startDeg * Math.PI) / 180;
  let end = (endDeg * Math.PI) / 180;
  while (end <= start) end += Math.PI * 2;
  const pts: DxfPoint[] = [];
  for (let i = 0; i <= segments; i++) {
    const t = start + ((end - start) * i) / segments;
    pts.push({ x: cx + Math.cos(t) * r, y: cy + Math.sin(t) * r });
  }
  return pts;
}

function escapeAttr(val: string): string {
  return val.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
}

/**
 * Default client-side ASCII DXF parser adapter.
 * Converts LINE, LWPOLYLINE, POLYLINE, CIRCLE, and ARC entities into normalized SVG
 * so DXF files feed straight into the unified multi-layer extrusion pipeline.
 */
export class AsciiDxfParserAdapter implements DxfParserAdapter {
  readonly id = 'ascii-dxf-adapter';
  readonly name = 'ASCII DXF Adapter';

  parse(dxfText: string): DxfParseResult {
    const warnings: string[] = [];
    const pairs = pairGroups(dxfText);
    const entities: DxfEntity[] = [];

    if (pairs.length < 4) {
      return {
        entities: [],
        layers: [],
        bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
        svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>',
        warnings: ['File DXF terlalu pendek atau tidak berformat ASCII.'],
      };
    }

    let inEntities = false;
    let i = 0;
    while (i < pairs.length) {
      const [code, val] = pairs[i];
      if (code === 0 && val === 'SECTION') {
        const next = pairs[i + 1];
        if (next && next[0] === 2 && next[1].toUpperCase() === 'ENTITIES') {
          inEntities = true;
          i += 2;
          continue;
        }
      }
      if (code === 0 && val === 'ENDSEC' && inEntities) {
        inEntities = false;
        break;
      }

      if (inEntities && code === 0) {
        const kind = val.toUpperCase();
        if (kind === 'LINE') {
          let layer = '0';
          let colorIndex: number | undefined;
          let x1 = 0,
            y1 = 0,
            x2 = 0,
            y2 = 0;
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [c, v] = pairs[i];
            if (c === 8) layer = v;
            else if (c === 62) colorIndex = Number.parseInt(v, 10);
            else if (c === 10) x1 = Number.parseFloat(v) || 0;
            else if (c === 20) y1 = Number.parseFloat(v) || 0;
            else if (c === 11) x2 = Number.parseFloat(v) || 0;
            else if (c === 21) y2 = Number.parseFloat(v) || 0;
            i++;
          }
          entities.push({
            type: 'LINE',
            layer,
            colorIndex,
            points: [
              { x: x1, y: y1 },
              { x: x2, y: y2 },
            ],
            closed: false,
          });
          continue;
        }

        if (kind === 'CIRCLE') {
          let layer = '0';
          let colorIndex: number | undefined;
          let cx = 0,
            cy = 0,
            r = 1;
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [c, v] = pairs[i];
            if (c === 8) layer = v;
            else if (c === 62) colorIndex = Number.parseInt(v, 10);
            else if (c === 10) cx = Number.parseFloat(v) || 0;
            else if (c === 20) cy = Number.parseFloat(v) || 0;
            else if (c === 40) r = Math.max(0.01, Number.parseFloat(v) || 1);
            i++;
          }
          entities.push({
            type: 'CIRCLE',
            layer,
            colorIndex,
            center: { x: cx, y: cy },
            radius: r,
            points: approximateArc(cx, cy, r, 0, 360, 32),
            closed: true,
          });
          continue;
        }

        if (kind === 'ARC') {
          let layer = '0';
          let colorIndex: number | undefined;
          let cx = 0,
            cy = 0,
            r = 1,
            sa = 0,
            ea = 180;
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [c, v] = pairs[i];
            if (c === 8) layer = v;
            else if (c === 62) colorIndex = Number.parseInt(v, 10);
            else if (c === 10) cx = Number.parseFloat(v) || 0;
            else if (c === 20) cy = Number.parseFloat(v) || 0;
            else if (c === 40) r = Math.max(0.01, Number.parseFloat(v) || 1);
            else if (c === 50) sa = Number.parseFloat(v) || 0;
            else if (c === 51) ea = Number.parseFloat(v) || 180;
            i++;
          }
          entities.push({
            type: 'ARC',
            layer,
            colorIndex,
            center: { x: cx, y: cy },
            radius: r,
            startAngle: sa,
            endAngle: ea,
            points: approximateArc(cx, cy, r, sa, ea, 24),
            closed: false,
          });
          continue;
        }

        if (kind === 'LWPOLYLINE') {
          let layer = '0';
          let colorIndex: number | undefined;
          let closed = false;
          const points: DxfPoint[] = [];
          let pendingX: number | null = null;
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [c, v] = pairs[i];
            if (c === 8) layer = v;
            else if (c === 62) colorIndex = Number.parseInt(v, 10);
            else if (c === 70) closed = (Number.parseInt(v, 10) & 1) === 1;
            else if (c === 10) pendingX = Number.parseFloat(v) || 0;
            else if (c === 20 && pendingX !== null) {
              points.push({ x: pendingX, y: Number.parseFloat(v) || 0 });
              pendingX = null;
            }
            i++;
          }
          if (points.length >= 2) {
            entities.push({ type: 'LWPOLYLINE', layer, colorIndex, points, closed });
          }
          continue;
        }

        if (kind === 'POLYLINE') {
          let layer = '0';
          let colorIndex: number | undefined;
          let closed = false;
          const points: DxfPoint[] = [];
          i++;
          while (i < pairs.length && pairs[i][0] !== 0) {
            const [c, v] = pairs[i];
            if (c === 8) layer = v;
            else if (c === 62) colorIndex = Number.parseInt(v, 10);
            else if (c === 70) closed = (Number.parseInt(v, 10) & 1) === 1;
            i++;
          }
          while (i < pairs.length) {
            if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'SEQEND') {
              i++;
              break;
            }
            if (pairs[i][0] === 0 && pairs[i][1].toUpperCase() === 'VERTEX') {
              let vx = 0,
                vy = 0;
              i++;
              while (i < pairs.length && pairs[i][0] !== 0) {
                if (pairs[i][0] === 10) vx = Number.parseFloat(pairs[i][1]) || 0;
                if (pairs[i][0] === 20) vy = Number.parseFloat(pairs[i][1]) || 0;
                i++;
              }
              points.push({ x: vx, y: vy });
              continue;
            }
            i++;
          }
          if (points.length >= 2) {
            entities.push({ type: 'POLYLINE', layer, colorIndex, points, closed });
          }
          continue;
        }
      }
      i++;
    }

    if (entities.length === 0) {
      warnings.push('Tidak ada entitas geometri DXF yang didukung (LINE, LWPOLYLINE, POLYLINE, CIRCLE, ARC).');
      return {
        entities: [],
        layers: [],
        bounds: { minX: 0, minY: 0, maxX: 100, maxY: 100 },
        svgMarkup: '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100"></svg>',
        warnings,
      };
    }

    let minX = Infinity,
      minY = Infinity,
      maxX = -Infinity,
      maxY = -Infinity;
    const layerSet = new Set<string>();
    for (const ent of entities) {
      layerSet.add(ent.layer);
      for (const p of ent.points) {
        if (p.x < minX) minX = p.x;
        if (p.y < minY) minY = p.y;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      }
    }

    const layers = Array.from(layerSet);
    const width = Math.max(1, maxX - minX);
    const height = Math.max(1, maxY - minY);
    const pad = Math.max(width, height) * 0.08;
    const strokeW = Math.max(width, height) * 0.018;

    const svgChildren: string[] = [];
    entities.forEach((ent, idx) => {
      const layerIdx = layers.indexOf(ent.layer);
      const color =
        (ent.colorIndex && ACI_PALETTE[ent.colorIndex]) ||
        LAYER_FALLBACK_COLORS[layerIdx % LAYER_FALLBACK_COLORS.length];

      if (ent.type === 'CIRCLE' && ent.center && ent.radius !== undefined) {
        const cy = maxY - (ent.center.y - minY);
        svgChildren.push(
          `<circle id="dxf_${escapeAttr(ent.layer)}_${idx}" cx="${ent.center.x.toFixed(3)}" cy="${cy.toFixed(3)}" r="${ent.radius.toFixed(3)}" fill="${color}" fill-opacity="0.22" stroke="${color}" stroke-width="${strokeW.toFixed(3)}" />`,
        );
        return;
      }

      const d = ent.points
        .map((p, pIdx) => {
          const sy = maxY - (p.y - minY);
          return `${pIdx === 0 ? 'M' : 'L'} ${p.x.toFixed(3)} ${sy.toFixed(3)}`;
        })
        .join(' ');
      const closedD = ent.closed ? `${d} Z` : d;
      if (ent.closed) {
        svgChildren.push(
          `<path id="dxf_${escapeAttr(ent.layer)}_${idx}" d="${closedD}" fill="${color}" fill-opacity="0.32" stroke="${color}" stroke-width="${(strokeW * 0.7).toFixed(3)}" />`,
        );
      } else {
        svgChildren.push(
          `<path id="dxf_${escapeAttr(ent.layer)}_${idx}" d="${closedD}" fill="none" stroke="${color}" stroke-width="${strokeW.toFixed(3)}" stroke-linecap="round" stroke-linejoin="round" />`,
        );
      }
    });

    const viewBox = `${(minX - pad).toFixed(2)} ${(minY - pad).toFixed(2)} ${(width + pad * 2).toFixed(2)} ${(height + pad * 2).toFixed(2)}`;
    const svgMarkup = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${viewBox}">${svgChildren.join('')}</svg>`;

    return {
      entities,
      layers,
      bounds: { minX, minY, maxX, maxY },
      svgMarkup,
      warnings,
    };
  }
}

export const defaultDxfAdapter: DxfParserAdapter = new AsciiDxfParserAdapter();
