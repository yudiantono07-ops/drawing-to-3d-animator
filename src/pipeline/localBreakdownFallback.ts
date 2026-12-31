import type {
  BreakdownConnectorRow,
  BreakdownMaterialRow,
  BreakdownOtherCodeRow,
  BreakdownTopology,
  BreakdownWireRow,
  ConfidenceStatus,
  HarnessBreakdownDoc,
  MaterialCategory,
  OtherCodeCategory,
} from './breakdownTypes';
import type { HarnessSpec } from './harnessTypes';
import type { PdfPagePayload } from './pdfAdapter';

export interface LocalBreakdownParams {
  docId: string;
  fileName: string;
  pageCount: number;
  pages: PdfPagePayload[];
  harnessSpec: HarnessSpec;
  fallbackReason?: string;
}

const HEADER_HINT_RE =
  /^(no\.?|part\s*no|nama\s*item|color|colour|con\s*name|connector|category|kategori|code|kode|item|qty|jumlah)\b/i;

const CJK_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;

const KNOWN_MFRS = [
  'YAZAKI',
  'SUMITOMO',
  'JST',
  'MOLEX',
  'TE CONNECTIVITY',
  'TYCO',
  'AMP',
  'DEUTSCH',
  'DELPHI',
  'APTIV',
  'HIROSE',
  'KET',
  'KUM',
  'FURUKAWA',
];

function cleanToken(raw: string, max = 120): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, max);
}

function guessMetadataFromTextAndFile(
  allText: string,
  fileName: string,
): { drawing_no: string; assy_no: string; rev_no: string } {
  const base = fileName.replace(/\.[^.]+$/, '').replace(/_sample$/i, '').trim();

  const dwgMatch =
    allText.match(/(?:DWG\s*NO|DRAWING\s*NO|図番)\s*[:：#.]?\s*([A-Z0-9][A-Z0-9._/-]{3,36})/i) ||
    base.match(/^([A-Z0-9]{4,}[-_][A-Z0-9._-]{2,})/i);
  const assyMatch = allText.match(
    /(?:ASSY\s*NO|PART\s*NO|品番|品名番号)\s*[:：#.]?\s*([A-Z0-9][A-Z0-9._/-]{3,36})/i,
  );
  const revMatch =
    allText.match(/(?:REV(?:ISION)?\.?\s*NO?|改訂)\s*[:：#.]?\s*([A-Z0-9]{1,8})/i) ||
    base.match(/[-_](R\d+|00\d|\d{2,3})$/i);

  return {
    drawing_no: dwgMatch?.[1]?.trim() || base.slice(0, 40) || 'HARNESS',
    assy_no: assyMatch?.[1]?.trim() || '-',
    rev_no: revMatch?.[1]?.trim().toUpperCase() || 'R0',
  };
}

function detectMaterialCategory(line: string): MaterialCategory | null {
  if (/corrugat|cot[-_\s]|tube|sleeve|コルゲート|チューブ|チューブ/i.test(line)) {
    return 'corrugated_tube';
  }
  if (/tape|taping|vinyl|pvc|テープ|巻/i.test(line)) return 'taping';
  if (/clip|clamp|holder|band|tie|クリップ|クランプ|バンド/i.test(line)) return 'clip';
  if (/tag|label|stamp|name\s*plate|タグ|ラベル|表示/i.test(line)) return 'tag';
  if (/\bcap\b|cover|boot|キャップ|カバー|ブーツ/i.test(line)) return 'cap';
  if (/\bseal\b|grommet|plug|シール|グロメット|プラグ/i.test(line)) return 'seal';
  return null;
}

function extractPartNo(line: string): string {
  const m = line.match(
    /\b([A-Z0-9]{2,6}[-/][A-Z0-9]{2,8}(?:[-/][A-Z0-9]{1,6})?|[0-9]{4}[-][0-9]{4}(?:[-][0-9]{1,3})?)\b/,
  );
  return m?.[1] || '';
}

function parsePdfTextLayerLocally(pages: PdfPagePayload[]): {
  wires: BreakdownWireRow[];
  connectors: BreakdownConnectorRow[];
  materials: BreakdownMaterialRow[];
  otherCodes: BreakdownOtherCodeRow[];
  notes: string[];
} {
  const wires: BreakdownWireRow[] = [];
  const connectors: BreakdownConnectorRow[] = [];
  const materials: BreakdownMaterialRow[] = [];
  const otherCodes: BreakdownOtherCodeRow[] = [];
  const notes: string[] = [];

  const seenWireKey = new Set<string>();
  const seenConnKey = new Set<string>();
  const seenMatKey = new Set<string>();
  const seenOtherKey = new Set<string>();

  const wireSpecRe =
    /\b((?:AVSS|AVS|AVX|AEX|CIVUS|CAVS|HF|UL\d{3,4})\s*[0-9.]+(?:\s*(?:SQ|mm2?))?(?:\s*[A-Z]{1,3}(?:\/[A-Z]{1,2})?)?)\b/i;
  const connTokenRe = /\b((?:CN|CON|CONN|ECU|SW|SNS|RLY|FUSE|J|P|X)[-_\s]?\d{1,3}[A-Z]?)\b/gi;
  const colorCodeRe =
    /\b((?:BLK|BRN|RED|ORN|YEL|GRN|BLU|VIO|GRY|WHT|PNK|LBU|BK|BR|R|O|Y|G|L|V|GR|W|P|SB|LG)(?:\/[A-Z]{1,3})?)\b/;

  for (const page of pages) {
    const rawText = (page.text || '').trim();
    if (!rawText) continue;

    const lines = rawText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter((l) => l.length >= 2);

    for (const line of lines) {
      if (notes.length < 10 && /(note|remark|attention|caution|注記|注意|備考)/i.test(line)) {
        notes.push(cleanToken(line, 180));
      }

      // 1) Detect wire specification lines (e.g. AVSS 0.5 R/W CN-01 -> CN-02)
      const wireMatch = line.match(wireSpecRe);
      if (wireMatch && wires.length < 300) {
        const spec = cleanToken(wireMatch[1], 60);
        const connMatches = Array.from(line.matchAll(connTokenRe)).map((m) =>
          m[1].replace(/\s+/g, '').toUpperCase(),
        );
        const colorExtra = !/\//.test(spec) ? line.match(colorCodeRe)?.[1] : '';
        const colorTypeSize = cleanToken(colorExtra ? `${spec} ${colorExtra}` : spec, 80);
        const fromCon = connMatches[0] || 'needs_review';
        const toCon = connMatches[1] || 'needs_review';
        const key = `${colorTypeSize}:${fromCon}:${toCon}:${page.pageNumber}`;
        if (!seenWireKey.has(key)) {
          seenWireKey.add(key);
          wires.push({
            id: `w_loc_${wires.length + 1}`,
            no: String(wires.length + 1),
            color_type_size: colorTypeSize,
            twist: /twist|ツイスト/i.test(line) ? 'TW' : '-',
            from_con: fromCon,
            from_terminal: '-',
            from_plating: '-',
            from_seal: '-',
            to_con: toCon,
            to_terminal: '-',
            to_plating: '-',
            to_seal: '-',
            raw_text: cleanToken(line, 200),
            confidence: fromCon !== 'needs_review' && toCon !== 'needs_review' ? 'medium' : 'needs_review',
            source_page: page.pageNumber,
          });
        }
        continue;
      }

      // 2) Detect materials (tape, tube/COT, clip, seal, tag, cap)
      const matCat = detectMaterialCategory(line);
      if (matCat && materials.length < 200) {
        const partNo = extractPartNo(line) || 'needs_review';
        const countMatch = line.match(/(?:qty|x|×|pcs|本|個|ヶ)\s*[:：]?\s*(\d{1,3})/i);
        const qty = countMatch ? Math.max(1, Number(countMatch[1])) : 1;
        const matName = cleanToken(line, 90);
        const key = `${matCat}:${partNo}:${matName.toLowerCase()}`;
        if (!seenMatKey.has(key)) {
          seenMatKey.add(key);
          materials.push({
            id: `m_loc_${materials.length + 1}`,
            category: matCat,
            name: matName,
            part_no: partNo,
            color: /black|blk|黒/i.test(line)
              ? 'BLK'
              : /white|wht|白/i.test(line)
                ? 'WHT'
                : /yellow|yel|黄/i.test(line)
                  ? 'YEL'
                  : /red|赤/i.test(line)
                    ? 'RED'
                    : /blue|blu|青/i.test(line)
                      ? 'BLU'
                      : '-',
            angle: '-',
            count: qty,
            raw_text: cleanToken(line, 200),
            confidence: partNo !== 'needs_review' ? 'medium' : 'needs_review',
            source_page: page.pageNumber,
          });
        }
        continue;
      }

      // 3) Detect connector codes / manufacturers
      const foundMfr = KNOWN_MFRS.find((m) => line.toUpperCase().includes(m));
      const foundConns = Array.from(line.matchAll(connTokenRe)).map((m) =>
        m[1].replace(/\s+/g, '').toUpperCase(),
      );
      if ((foundConns.length > 0 || foundMfr) && connectors.length < 150) {
        const partNo = extractPartNo(line) || 'needs_review';
        const conName = foundConns[0] || (foundMfr ? `${foundMfr}_${connectors.length + 1}` : `CON_${connectors.length + 1}`);
        const key = `${conName}:${partNo}`;
        if (!seenConnKey.has(key)) {
          seenConnKey.add(key);
          connectors.push({
            id: `c_loc_${connectors.length + 1}`,
            con_name: conName,
            manufacturer: foundMfr || '-',
            housing_part_no: partNo,
            terminal_part_no: '-',
            wire_size: line.match(/\b([0-9.]+)\s*(?:SQ|mm2?)\b/i)?.[0] || '-',
            harness_seal: '-',
            retainer_lock_plate: '-',
            sealing_plug: '-',
            other: '-',
            qty: 1,
            raw_text: cleanToken(line, 200),
            confidence: partNo !== 'needs_review' ? 'medium' : 'needs_review',
            source_page: page.pageNumber,
          });
        }
        continue;
      }

      // 4) Collect CJK/Japanese labels or extra alphanumeric reference codes
      const hasCjk = CJK_RE.test(line);
      const refCode = extractPartNo(line);
      if ((hasCjk || refCode) && otherCodes.length < 180) {
        const key = `${refCode}:${line.slice(0, 40)}`;
        if (!seenOtherKey.has(key)) {
          seenOtherKey.add(key);
          otherCodes.push({
            id: `oc_loc_${otherCodes.length + 1}`,
            code: refCode || '-',
            category: hasCjk ? 'japanese_label' : 'reference_no',
            label: hasCjk ? 'Teks Jepang (Layer PDF)' : 'Kode Referensi (Layer PDF)',
            raw_text: cleanToken(line, 240),
            translation_en: '',
            source_page: page.pageNumber,
            confidence: 'needs_review',
          });
        }
      }
    }
  }

  return { wires, connectors, materials, otherCodes, notes };
}

function harnessSpecToTopology(spec: HarnessSpec): BreakdownTopology {
  let cursorX = 0;
  const trunk_segments = spec.trunkSegments.map((t) => {
    const seg = {
      id: t.id,
      label: t.label,
      length_mm: t.lengthMm,
      color_hint: t.colorHint,
      bundle_radius: t.bundleRadius,
      from_x_mm: cursorX,
      to_x_mm: cursorX + t.lengthMm,
    };
    cursorX += t.lengthMm;
    return seg;
  });

  const branches = spec.branches.map((b) => ({
    id: b.id,
    from_node_id: b.fromNodeId,
    to_node_id: b.toNodeId,
    length_mm: b.lengthMm,
    angle_deg: b.angleDeg,
    connector_code: b.connectorCode || b.toNodeId || '',
    color_hint: b.colorHint,
    bundle_radius: b.bundleRadius,
  }));

  const taping_markers: BreakdownTopology['taping_markers'] = [];
  spec.branches.forEach((b) => {
    b.tapingMarkersMm.forEach((offset, idx) => {
      taping_markers.push({
        id: `tm_${b.id}_${idx + 1}`,
        target_id: b.id,
        offset_mm: offset,
        category: idx % 2 === 0 ? 'taping' : 'corrugated_tube',
        label: idx % 2 === 0 ? 'Tape' : 'COT',
      });
    });
  });

  const connectors_pos = spec.connectors.map((c, idx) => ({
    code: c.code,
    label: c.label,
    side: c.side,
    x_mm: Math.round((idx / Math.max(1, spec.connectors.length - 1)) * Math.max(600, cursorX)),
    y_mm: c.side === 'top' ? 180 : c.side === 'bottom' ? -180 : 0,
    z_mm: 0,
  }));

  return {
    units: 'mm',
    trunk_segments,
    branches,
    taping_markers,
    connectors_pos,
  };
}

/**
 * Build a complete, editable, export-ready `HarnessBreakdownDoc` entirely locally in the browser
 * using PDF.js embedded text-layer parsing + visual contour skeleton topology.
 * Never blocks the user when `GEMINI_API_KEY` is missing, placeholder, or invalid.
 */
export function buildLocalBreakdownDocFromSources(
  params: LocalBreakdownParams,
): HarnessBreakdownDoc {
  const { docId, fileName, pageCount, pages, harnessSpec, fallbackReason } = params;
  const allText = pages.map((p) => p.text || '').join('\n');
  const meta = guessMetadataFromTextAndFile(allText, fileName);
  const parsed = parsePdfTextLayerLocally(pages);
  const hasTextLayer = allText.trim().length >= 8;

  const connectors =
    parsed.connectors.length > 0
      ? parsed.connectors
      : harnessSpec.connectors.map((c, idx) => ({
          id: `c_draft_${idx + 1}`,
          con_name: c.code,
          manufacturer: '-',
          housing_part_no: 'needs_review',
          terminal_part_no: '-',
          wire_size: '-',
          harness_seal: '-',
          retainer_lock_plate: '-',
          sealing_plug: '-',
          other: c.label,
          qty: 1,
          raw_text: '',
          confidence: 'needs_review' as ConfidenceStatus,
          source_page: 1,
        }));

  const materials =
    parsed.materials.length > 0
      ? parsed.materials
      : [
          {
            id: 'm_draft_1',
            category: 'taping' as MaterialCategory,
            name: 'Taping Harness (Draf)',
            part_no: 'needs_review',
            color: '-',
            angle: '-',
            count: Math.max(
              1,
              harnessSpec.branches.reduce((acc, b) => acc + b.tapingMarkersMm.length, 0),
            ),
            raw_text: '',
            confidence: 'needs_review' as ConfidenceStatus,
            source_page: 1,
          },
          {
            id: 'm_draft_2',
            category: 'corrugated_tube' as MaterialCategory,
            name: 'Corrugated Tube Trunk (Draf)',
            part_no: 'needs_review',
            color: '-',
            angle: '-',
            count: Math.max(1, harnessSpec.trunkSegments.length),
            raw_text: '',
            confidence: 'needs_review' as ConfidenceStatus,
            source_page: 1,
          },
        ];

  const wires =
    parsed.wires.length > 0
      ? parsed.wires
      : harnessSpec.branches.map((b, idx) => ({
          id: `w_draft_${idx + 1}`,
          no: String(idx + 1),
          color_type_size: 'needs_review',
          twist: '-',
          from_con: b.fromNodeId,
          from_terminal: '-',
          from_plating: '-',
          from_seal: '-',
          to_con: b.connectorCode || b.toNodeId || 'needs_review',
          to_terminal: '-',
          to_plating: '-',
          to_seal: '-',
          raw_text: '',
          confidence: 'needs_review' as ConfidenceStatus,
          source_page: 1,
        }));

  const summaryNote = hasTextLayer
    ? `Mode Lokal (layer teks PDF.js): ${parsed.wires.length} kabel, ${parsed.connectors.length} konektor, ${parsed.materials.length} material terdeteksi dari teks.`
    : 'Mode Lokal (tanpa layer teks PDF): draf Partlist dibuat dari struktur 3D — silakan Paste TSV dari Excel/OCR atau edit baris langsung.';

  const warningText = fallbackReason
    ? `${fallbackReason} Menggunakan Mode Lokal — draf Partlist dapat diedit atau di-paste TSV langsung.`
    : 'Mode Lokal aktif (teks PDF.js + draf Partlist). AI Vision otomatis dipakai saat GEMINI_API_KEY aktif di server.';

  return {
    summary: {
      doc_id: docId,
      drawing_no: meta.drawing_no,
      assy_no: meta.assy_no,
      rev_no: meta.rev_no,
      source_file_name: fileName,
      page_count: Math.max(1, pageCount),
      total_wire: wires.length,
      notes: [summaryNote, ...parsed.notes].slice(0, 12),
      extraction_mode: 'local_fallback',
      extraction_passes: hasTextLayer
        ? ['Lokal: Layer Teks PDF.js', 'Lokal: Heuristik Kontur 3D']
        : ['Lokal: Heuristik Kontur 3D', 'Lokal: Draf Partlist'],
      extraction_warning: warningText,
      updated_at: new Date().toISOString(),
    },
    wires,
    connectors,
    materials,
    other_codes: parsed.otherCodes,
    topology: harnessSpecToTopology(harnessSpec),
  };
}

export type TsvPasteTarget = 'summary' | 'wires' | 'connectors' | 'materials' | 'other_codes';

function splitTabularLine(line: string): string[] {
  if (line.includes('\t')) {
    return line.split('\t').map((cell) => cell.trim());
  }
  if (line.includes(';')) {
    return line.split(';').map((cell) => cell.trim());
  }
  // Safe basic CSV split supporting quoted values
  const cols: string[] = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  cols.push(cur.trim());
  return cols;
}

function normalizeMaterialCategory(raw: string): MaterialCategory {
  const lower = raw.toLowerCase();
  if (lower.includes('corrugat') || lower.includes('tube') || lower.includes('cot')) {
    return 'corrugated_tube';
  }
  if (lower.includes('tap')) return 'taping';
  if (lower.includes('tag') || lower.includes('label')) return 'tag';
  if (lower.includes('cap') || lower.includes('cover')) return 'cap';
  if (lower.includes('seal') || lower.includes('grommet')) return 'seal';
  if (lower.includes('clip') || lower.includes('clamp')) return 'clip';
  return 'other';
}

function normalizeOtherCategory(raw: string): OtherCodeCategory {
  const lower = raw.toLowerCase();
  if (lower.includes('supplier')) return 'supplier_part';
  if (lower.includes('wire') || lower.includes('color') || lower.includes('avss')) {
    return 'wire_color_spec';
  }
  if (lower.includes('tube') || lower.includes('cot') || lower.includes('material')) {
    return 'material_tube';
  }
  if (lower.includes('remark') || lower.includes('note') || lower.includes('catatan')) {
    return 'remark_note';
  }
  if (lower.includes('tag') || lower.includes('stamp')) return 'tag_stamp';
  if (lower.includes('ref')) return 'reference_no';
  if (lower.includes('jp') || lower.includes('kanji') || lower.includes('japan')) {
    return 'japanese_label';
  }
  return 'other';
}

function normalizeConfidence(raw: string | undefined): ConfidenceStatus {
  const lower = (raw || '').toLowerCase();
  if (lower === 'high' || lower === 'ok') return 'high';
  if (lower === 'medium' || lower === 'sedang') return 'medium';
  return 'high';
}

export interface ParsedTsvResult {
  addedCount: number;
  wires: BreakdownWireRow[];
  connectors: BreakdownConnectorRow[];
  materials: BreakdownMaterialRow[];
  otherCodes: BreakdownOtherCodeRow[];
}

/**
 * Parse pasted TSV/CSV/semicolon rows into structured Partlist records.
 */
export function parsePastedTsv(
  rawInput: string,
  target: TsvPasteTarget,
  existingCount = 0,
): ParsedTsvResult {
  const rawLines = rawInput
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (rawLines.length === 0) {
    return { addedCount: 0, wires: [], connectors: [], materials: [], otherCodes: [] };
  }

  const parsedRows = rawLines.map(splitTabularLine);
  const firstRowJoined = parsedRows[0].join(' ').trim();
  const dataRows = HEADER_HINT_RE.test(firstRowJoined) ? parsedRows.slice(1) : parsedRows;

  const stamp = Date.now();
  const wires: BreakdownWireRow[] = [];
  const connectors: BreakdownConnectorRow[] = [];
  const materials: BreakdownMaterialRow[] = [];
  const otherCodes: BreakdownOtherCodeRow[] = [];

  if (target === 'wires') {
    dataRows.forEach((cols, i) => {
      if (cols.every((c) => !c)) return;
      const isShort = cols.length <= 4;
      wires.push({
        id: `w_tsv_${stamp}_${i}`,
        no: isShort ? String(existingCount + i + 1) : cols[0] || String(existingCount + i + 1),
        color_type_size: isShort ? cols[0] || 'needs_review' : cols[1] || 'needs_review',
        twist: isShort ? '-' : cols[2] || '-',
        from_con: isShort ? cols[1] || 'needs_review' : cols[3] || 'needs_review',
        from_terminal: isShort ? '-' : cols[4] || '-',
        from_plating: isShort ? '-' : cols[5] || '-',
        from_seal: isShort ? '-' : cols[6] || '-',
        to_con: isShort ? cols[2] || 'needs_review' : cols[7] || 'needs_review',
        to_terminal: isShort ? '-' : cols[8] || '-',
        to_plating: isShort ? '-' : cols[9] || '-',
        to_seal: isShort ? '-' : cols[10] || '-',
        raw_text: cols.join(' | ').slice(0, 220),
        confidence: cols[12] ? normalizeConfidence(cols[12]) : 'high',
        source_page: Math.max(1, Number(cols[13]) || 1),
      });
    });
  } else if (target === 'connectors') {
    dataRows.forEach((cols, i) => {
      if (cols.every((c) => !c)) return;
      connectors.push({
        id: `c_tsv_${stamp}_${i}`,
        con_name: cols[0] || `CON_${existingCount + i + 1}`,
        manufacturer: cols[1] || '-',
        housing_part_no: cols[2] || 'needs_review',
        terminal_part_no: cols[3] || '-',
        wire_size: cols[4] || '-',
        harness_seal: cols[5] || '-',
        retainer_lock_plate: cols[6] || '-',
        sealing_plug: cols[7] || '-',
        other: cols[8] || '-',
        qty: Math.max(1, Number(cols[9]) || 1),
        raw_text: cols[10] || cols.join(' | ').slice(0, 220),
        confidence: cols[11] ? normalizeConfidence(cols[11]) : 'high',
        source_page: Math.max(1, Number(cols[12]) || 1),
      });
    });
  } else if (target === 'materials') {
    dataRows.forEach((cols, i) => {
      if (cols.every((c) => !c)) return;
      materials.push({
        id: `m_tsv_${stamp}_${i}`,
        category: normalizeMaterialCategory(cols[0] || 'other'),
        name: cols[1] || cols[0] || `Material ${existingCount + i + 1}`,
        part_no: cols[2] || 'needs_review',
        color: cols[3] || '-',
        angle: cols[4] || '-',
        count: Math.max(1, Number(cols[5]) || 1),
        raw_text: cols[6] || cols.join(' | ').slice(0, 220),
        confidence: cols[7] ? normalizeConfidence(cols[7]) : 'high',
        source_page: Math.max(1, Number(cols[8]) || 1),
      });
    });
  } else if (target === 'other_codes') {
    dataRows.forEach((cols, i) => {
      if (cols.every((c) => !c)) return;
      otherCodes.push({
        id: `oc_tsv_${stamp}_${i}`,
        code: cols[0] || '-',
        category: normalizeOtherCategory(cols[1] || 'other'),
        label: cols[2] || 'Kode / Catatan',
        raw_text: cols[3] || cols.join(' | ').slice(0, 240),
        translation_en: cols[4] || '',
        confidence: cols[5] ? normalizeConfidence(cols[5]) : 'high',
        source_page: Math.max(1, Number(cols[6]) || 1),
      });
    });
  } else {
    // Smart summary importer: `Part No | Nama Item | Kategori | Qty | Satuan | Keterangan`
    // Routes wire -> wires, housing/connector -> connectors, everything else -> materials
    dataRows.forEach((cols, i) => {
      if (cols.every((c) => !c)) return;
      // Support both 6-col (`Part No | Nama | Kategori | Qty | Satuan | Keterangan`)
      // and exported 7-col (`Part No | Nama | Sumber | Kategori | Qty | Satuan | Keterangan`)
      const hasSourceCol =
        cols.length >= 7 && /^(wire|connector|material)$/i.test(cols[2] || '');
      const partNo = cols[0] || 'needs_review';
      const itemName = cols[1] || partNo;
      const catRaw = (hasSourceCol ? cols[3] : cols[2]) || 'other';
      const qtyRaw = hasSourceCol ? cols[4] : cols[3];
      const qty = Math.max(1, Number(qtyRaw) || 1);
      const remarks = (hasSourceCol ? cols[6] : cols[5]) || '';

      if (/wire|kabel/i.test(catRaw)) {
        wires.push({
          id: `w_sum_${stamp}_${i}`,
          no: String(existingCount + wires.length + 1),
          color_type_size: partNo !== 'needs_review' ? partNo : itemName,
          twist: '-',
          from_con: 'needs_review',
          from_terminal: '-',
          from_plating: '-',
          from_seal: '-',
          to_con: 'needs_review',
          to_terminal: '-',
          to_plating: '-',
          to_seal: '-',
          raw_text: remarks || itemName,
          confidence: 'medium',
          source_page: 1,
        });
      } else if (/housing|connector|konektor/i.test(catRaw)) {
        connectors.push({
          id: `c_sum_${stamp}_${i}`,
          con_name: itemName.replace(/^Housing\s+/i, '').slice(0, 32) || `CON_${i + 1}`,
          manufacturer: remarks || '-',
          housing_part_no: partNo,
          terminal_part_no: '-',
          wire_size: '-',
          harness_seal: '-',
          retainer_lock_plate: '-',
          sealing_plug: '-',
          other: '-',
          qty,
          raw_text: cols.join(' | ').slice(0, 220),
          confidence: 'high',
          source_page: 1,
        });
      } else {
        materials.push({
          id: `m_sum_${stamp}_${i}`,
          category: normalizeMaterialCategory(catRaw),
          name: itemName,
          part_no: partNo,
          color: '-',
          angle: '-',
          count: qty,
          raw_text: remarks || cols.join(' | ').slice(0, 220),
          confidence: 'high',
          source_page: 1,
        });
      }
    });
  }

  return {
    addedCount: wires.length + connectors.length + materials.length + otherCodes.length,
    wires,
    connectors,
    materials,
    otherCodes,
  };
}
