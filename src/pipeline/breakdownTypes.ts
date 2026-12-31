export type ConfidenceStatus = 'high' | 'medium' | 'needs_review';

export type MaterialCategory =
  | 'taping'
  | 'corrugated_tube'
  | 'tag'
  | 'cap'
  | 'seal'
  | 'clip'
  | 'other';

export type OtherCodeCategory =
  | 'supplier_part'
  | 'wire_color_spec'
  | 'material_tube'
  | 'remark_note'
  | 'tag_stamp'
  | 'reference_no'
  | 'japanese_label'
  | 'other';

export interface BreakdownSummary {
  doc_id: string;
  drawing_no: string;
  assy_no: string;
  rev_no: string;
  source_file_name: string;
  page_count: number;
  total_wire: number;
  notes: string[];
  extraction_mode: 'gemini_vision' | 'external_api' | 'local_fallback' | 'error';
  extraction_passes?: string[];
  extraction_warning?: string;
  updated_at: string;
}

export interface BreakdownWireRow {
  id: string;
  no: string;
  color_type_size: string;
  twist: string;
  from_con: string;
  from_terminal: string;
  from_plating: string;
  from_seal: string;
  to_con: string;
  to_terminal: string;
  to_plating: string;
  to_seal: string;
  raw_text?: string;
  confidence: ConfidenceStatus;
  source_page: number;
}

export interface BreakdownConnectorRow {
  id: string;
  con_name: string;
  manufacturer: string;
  housing_part_no: string;
  terminal_part_no: string;
  wire_size: string;
  harness_seal: string;
  retainer_lock_plate: string;
  sealing_plug: string;
  other: string;
  qty: number;
  raw_text?: string;
  confidence: ConfidenceStatus;
  source_page: number;
}

export interface BreakdownMaterialRow {
  id: string;
  category: MaterialCategory;
  name: string;
  part_no: string;
  color: string;
  angle: string;
  count: number;
  raw_text?: string;
  confidence: ConfidenceStatus;
  source_page: number;
}

export interface BreakdownOtherCodeRow {
  id: string;
  code: string;
  category: OtherCodeCategory;
  label: string;
  raw_text: string;
  translation_en: string;
  source_page: number;
  confidence: ConfidenceStatus;
}

export interface TopologyTrunkSegment {
  id: string;
  label: string;
  length_mm: number;
  color_hint?: string;
  bundle_radius?: number;
  from_x_mm: number;
  to_x_mm: number;
}

export interface TopologyBranch {
  id: string;
  from_node_id: string;
  to_node_id: string;
  length_mm: number;
  angle_deg: number;
  connector_code: string;
  color_hint?: string;
  bundle_radius?: number;
}

export interface TopologyTapingMarker {
  id: string;
  target_id: string;
  offset_mm: number;
  category: 'taping' | 'corrugated_tube' | 'clip' | 'tag';
  label?: string;
  color?: string;
}

export interface TopologyConnectorPos {
  code: string;
  label: string;
  side: 'left' | 'right' | 'top' | 'bottom' | 'center';
  x_mm: number;
  y_mm: number;
  z_mm: number;
}

export interface BreakdownTopology {
  units: 'mm';
  trunk_segments: TopologyTrunkSegment[];
  branches: TopologyBranch[];
  taping_markers: TopologyTapingMarker[];
  connectors_pos: TopologyConnectorPos[];
}

export interface HarnessBreakdownDoc {
  summary: BreakdownSummary;
  wires: BreakdownWireRow[];
  connectors: BreakdownConnectorRow[];
  materials: BreakdownMaterialRow[];
  other_codes: BreakdownOtherCodeRow[];
  topology: BreakdownTopology;
}

export interface HighlightTarget {
  connectors: string[];
  branchIds: string[];
  materialTargetIds: string[];
  label?: string;
}

/**
 * Compute deterministic short SHA-256 doc_id from raw file bytes in browser.
 */
export async function computeDocId(bytes: ArrayBuffer): Promise<string> {
  const hashBuffer = await crypto.subtle.digest('SHA-256', bytes);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  const hex = hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
  return `doc_${hex.slice(0, 12)}`;
}

/**
 * Build sanitized export filename matching `{drawing_no}_{rev_no}_{YYYYMMDD}`.
 */
export function buildExportBaseName(summary: Pick<BreakdownSummary, 'drawing_no' | 'rev_no'>): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  const clean = (val: string, fallback: string) =>
    val
      .trim()
      .replace(/[^a-zA-Z0-9-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40) || fallback;

  return `${clean(summary.drawing_no, 'HARNESS')}_${clean(summary.rev_no, 'R0')}_${y}${m}${d}`;
}

export function countNeedsReview(doc: HarnessBreakdownDoc | null): number {
  if (!doc) return 0;
  let total = 0;
  doc.wires.forEach((w) => {
    if (w.confidence === 'needs_review') total++;
  });
  doc.connectors.forEach((c) => {
    if (c.confidence === 'needs_review') total++;
  });
  doc.materials.forEach((m) => {
    if (m.confidence === 'needs_review') total++;
  });
  (doc.other_codes || []).forEach((o) => {
    if (o.confidence === 'needs_review') total++;
  });
  return total;
}

const HISTORY_STORAGE_KEY = 'drawing3d_harness_doc_history_v1';
const MAX_HISTORY_DOCS = 20;

function normalizeLoadedDoc(raw: Partial<HarnessBreakdownDoc>): HarnessBreakdownDoc | null {
  if (!raw || !raw.summary || !raw.topology) return null;
  return {
    summary: raw.summary,
    wires: Array.isArray(raw.wires) ? raw.wires : [],
    connectors: Array.isArray(raw.connectors) ? raw.connectors : [],
    materials: Array.isArray(raw.materials) ? raw.materials : [],
    other_codes: Array.isArray(raw.other_codes) ? raw.other_codes : [],
    topology: {
      units: 'mm',
      trunk_segments: Array.isArray(raw.topology.trunk_segments) ? raw.topology.trunk_segments : [],
      branches: Array.isArray(raw.topology.branches) ? raw.topology.branches : [],
      taping_markers: Array.isArray(raw.topology.taping_markers) ? raw.topology.taping_markers : [],
      connectors_pos: Array.isArray(raw.topology.connectors_pos) ? raw.topology.connectors_pos : [],
    },
  };
}

export function loadDocHistory(): HarnessBreakdownDoc[] {
  try {
    const raw = localStorage.getItem(HISTORY_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((item) => normalizeLoadedDoc(item as Partial<HarnessBreakdownDoc>))
      .filter((item): item is HarnessBreakdownDoc => Boolean(item));
  } catch {
    return [];
  }
}

export function saveDocSnapshot(doc: HarnessBreakdownDoc): HarnessBreakdownDoc[] {
  const current = loadDocHistory();
  const next = [
    doc,
    ...current.filter((item) => item.summary.doc_id !== doc.summary.doc_id),
  ].slice(0, MAX_HISTORY_DOCS);
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota warnings gracefully
  }
  return next;
}

export function deleteDocSnapshot(docId: string): HarnessBreakdownDoc[] {
  const next = loadDocHistory().filter((item) => item.summary.doc_id !== docId);
  try {
    localStorage.setItem(HISTORY_STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors
  }
  return next;
}

export interface AggregatedMaterialSummary {
  key: string;
  part_no: string;
  name: string;
  source: 'wire' | 'connector' | 'material';
  category: string;
  total_qty: number;
  unit: string;
  remarks: string;
  needs_review: boolean;
}

function defaultUnitForCategory(category: string): string {
  switch (category) {
    case 'wire':
      return 'pcs (jalur)';
    case 'taping':
      return 'titik/roll';
    case 'corrugated_tube':
      return 'pcs/potong';
    case 'connector_housing':
      return 'set';
    default:
      return 'pcs';
  }
}

export function aggregateBomSummary(doc: HarnessBreakdownDoc): AggregatedMaterialSummary[] {
  const map = new Map<string, AggregatedMaterialSummary>();

  const addEntry = (
    partNo: string,
    name: string,
    source: 'wire' | 'connector' | 'material',
    category: string,
    qty: number,
    needsReview: boolean,
    unit?: string,
    remarks?: string,
  ) => {
    const cleanPart = (partNo || 'TBD').trim();
    const key = `${source}:${cleanPart.toLowerCase()}:${name.trim().toLowerCase()}`;
    const existing = map.get(key);
    const cleanRemark = (remarks || '').trim();
    if (existing) {
      existing.total_qty += qty;
      existing.needs_review = existing.needs_review || needsReview;
      if (cleanRemark && !existing.remarks.includes(cleanRemark)) {
        existing.remarks = existing.remarks ? `${existing.remarks}; ${cleanRemark}` : cleanRemark;
      }
    } else {
      map.set(key, {
        key,
        part_no: cleanPart,
        name: name.trim() || 'Item Tanpa Nama',
        source,
        category,
        total_qty: qty,
        unit: unit || defaultUnitForCategory(category),
        remarks: needsReview
          ? cleanRemark
            ? `Perlu cek · ${cleanRemark}`
            : 'Perlu cek'
          : cleanRemark || 'OK',
        needs_review: needsReview,
      });
    }
  };

  doc.wires.forEach((w) => {
    const spec = (w.color_type_size || 'Kabel').trim();
    const route = [w.from_con, w.to_con].filter((s) => s && s !== '-').join(' → ');
    addEntry(
      spec,
      `Wire ${spec}`,
      'wire',
      'wire',
      1,
      w.confidence === 'needs_review',
      'jalur',
      route || w.twist !== '-' ? [route, w.twist !== '-' ? `Twist ${w.twist}` : ''].filter(Boolean).join(', ') : '',
    );
  });

  doc.connectors.forEach((c) => {
    const nr = c.confidence === 'needs_review';
    const qty = c.qty || 1;
    const mfr = c.manufacturer && c.manufacturer !== '-' ? c.manufacturer : '';
    const wSize = c.wire_size && c.wire_size !== '-' ? `size ${c.wire_size}` : '';
    const baseNote = [mfr, wSize].filter(Boolean).join(', ');
    addEntry(c.housing_part_no, `Housing ${c.con_name}`, 'connector', 'connector_housing', qty, nr, 'set', baseNote);
    if (c.terminal_part_no && c.terminal_part_no !== '-') {
      addEntry(c.terminal_part_no, `Terminal ${c.con_name}`, 'connector', 'terminal', qty, nr, 'pcs', baseNote);
    }
    if (c.harness_seal && c.harness_seal !== '-') {
      addEntry(c.harness_seal, `Seal ${c.con_name}`, 'connector', 'seal', qty, nr, 'pcs', mfr);
    }
    if (c.retainer_lock_plate && c.retainer_lock_plate !== '-') {
      addEntry(c.retainer_lock_plate, `Retainer / Lock ${c.con_name}`, 'connector', 'retainer', qty, nr, 'pcs', mfr);
    }
    if (c.sealing_plug && c.sealing_plug !== '-') {
      addEntry(c.sealing_plug, `Sealing Plug ${c.con_name}`, 'connector', 'sealing_plug', qty, nr, 'pcs', mfr);
    }
  });

  doc.materials.forEach((m) => {
    const details = [
      m.color && m.color !== '-' ? `Warna: ${m.color}` : '',
      m.angle && m.angle !== '-' ? `Pitch/Sudut: ${m.angle}` : '',
    ]
      .filter(Boolean)
      .join(', ');
    addEntry(
      m.part_no,
      m.name,
      'material',
      m.category,
      m.count || 1,
      m.confidence === 'needs_review',
      defaultUnitForCategory(m.category),
      details,
    );
  });

  return Array.from(map.values()).sort((a, b) => a.category.localeCompare(b.category));
}

function tsvCell(val: string | number | boolean | null | undefined): string {
  return String(val ?? '')
    .replace(/\t/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .trim();
}

export function formatSummaryTsv(doc: HarnessBreakdownDoc): string {
  const rows = [
    ['Part No', 'Nama Item', 'Sumber', 'Kategori', 'Qty', 'Satuan', 'Keterangan / Status'].join('\t'),
    ...aggregateBomSummary(doc).map((item) =>
      [
        item.part_no,
        item.name,
        item.source,
        item.category,
        item.total_qty,
        item.unit,
        item.remarks,
      ]
        .map(tsvCell)
        .join('\t'),
    ),
  ];
  return rows.join('\n');
}

export function formatWiresTsv(wires: BreakdownWireRow[]): string {
  const rows = [
    [
      'No',
      'Color / Type / Size',
      'Twist',
      'From Con',
      'From Terminal',
      'From Plating',
      'From Seal',
      'To Con',
      'To Terminal',
      'To Plating',
      'To Seal',
      'Original EN/JP Text',
      'Confidence',
      'Page',
    ].join('\t'),
    ...wires.map((w) =>
      [
        w.no,
        w.color_type_size,
        w.twist,
        w.from_con,
        w.from_terminal,
        w.from_plating,
        w.from_seal,
        w.to_con,
        w.to_terminal,
        w.to_plating,
        w.to_seal,
        w.raw_text || '',
        w.confidence,
        w.source_page,
      ]
        .map(tsvCell)
        .join('\t'),
    ),
  ];
  return rows.join('\n');
}

export function formatConnectorsTsv(connectors: BreakdownConnectorRow[]): string {
  const rows = [
    [
      'Con Name',
      'Manufacturer',
      'Housing Part No',
      'Terminal Part No',
      'Wire Size',
      'Harness Seal',
      'Retainer / Lock Plate',
      'Sealing Plug',
      'Other',
      'Qty',
      'Original EN/JP Text',
      'Confidence',
      'Page',
    ].join('\t'),
    ...connectors.map((c) =>
      [
        c.con_name,
        c.manufacturer,
        c.housing_part_no,
        c.terminal_part_no,
        c.wire_size,
        c.harness_seal,
        c.retainer_lock_plate,
        c.sealing_plug,
        c.other,
        c.qty,
        c.raw_text || '',
        c.confidence,
        c.source_page,
      ]
        .map(tsvCell)
        .join('\t'),
    ),
  ];
  return rows.join('\n');
}

export function formatMaterialsTsv(materials: BreakdownMaterialRow[]): string {
  const rows = [
    ['Category', 'Name', 'Part No', 'Color', 'Angle', 'Count', 'Original EN/JP Text', 'Confidence', 'Page'].join('\t'),
    ...materials.map((m) =>
      [m.category, m.name, m.part_no, m.color, m.angle, m.count, m.raw_text || '', m.confidence, m.source_page]
        .map(tsvCell)
        .join('\t'),
    ),
  ];
  return rows.join('\n');
}

export function formatOtherCodesTsv(codes: BreakdownOtherCodeRow[]): string {
  const rows = [
    ['Code', 'Category', 'Label', 'Original EN/JP Text', 'EN Translation', 'Confidence', 'Page'].join('\t'),
    ...codes.map((o) =>
      [o.code, o.category, o.label, o.raw_text, o.translation_en, o.confidence, o.source_page]
        .map(tsvCell)
        .join('\t'),
    ),
  ];
  return rows.join('\n');
}

export function formatAllBomTsv(doc: HarnessBreakdownDoc): string {
  const sections = [
    [
      '=== METADATA ===',
      `Doc ID\t${tsvCell(doc.summary.doc_id)}`,
      `Drawing No\t${tsvCell(doc.summary.drawing_no)}`,
      `Assy No\t${tsvCell(doc.summary.assy_no)}`,
      `Rev No\t${tsvCell(doc.summary.rev_no)}`,
      `Source File\t${tsvCell(doc.summary.source_file_name)}`,
      `Page Count\t${tsvCell(doc.summary.page_count)}`,
      `Total Wire\t${tsvCell(doc.wires.length)}`,
      `Notes\t${tsvCell(doc.summary.notes.join(' | '))}`,
    ].join('\n'),
    '',
    '=== RINGKASAN MATERIAL ===',
    formatSummaryTsv(doc),
    '',
    '=== FROM-TO WIRE LIST ===',
    formatWiresTsv(doc.wires),
    '',
    '=== CONNECTOR & PART NO ===',
    formatConnectorsTsv(doc.connectors),
    '',
    '=== TAPING, TUBE & ACCESSORIES ===',
    formatMaterialsTsv(doc.materials),
    '',
    '=== KODE & CATATAN AI (OTHER CODES) ===',
    formatOtherCodesTsv(doc.other_codes || []),
  ];
  return sections.join('\n');
}

