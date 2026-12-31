import * as XLSX from 'xlsx';
import {
  aggregateBomSummary,
  buildExportBaseName,
  countNeedsReview,
  type HarnessBreakdownDoc,
} from '../pipeline/breakdownTypes';
import { triggerBlobDownload } from './exportService';

function csvCell(value: string | number | boolean | null | undefined): string {
  const s = String(value ?? '');
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Export complete multi-sheet Excel workbook (.xlsx) containing ALL rows without truncation:
 * 1. Ringkasan
 * 2. Wire List
 * 3. Connector
 * 4. Materials
 * 5. Kode & Catatan AI
 */
export function exportBreakdownXlsx(doc: HarnessBreakdownDoc): string {
  const wb = XLSX.utils.book_new();
  const baseName = buildExportBaseName(doc.summary);
  const bomSummary = aggregateBomSummary(doc);
  const needsReviewCount = countNeedsReview(doc);
  const otherCodes = doc.other_codes || [];

  const summaryHeader = [
    ['Doc ID', doc.summary.doc_id],
    ['Drawing No', doc.summary.drawing_no],
    ['Assy No', doc.summary.assy_no || '-'],
    ['Rev No', doc.summary.rev_no],
    ['File Sumber', doc.summary.source_file_name],
    ['Jumlah Halaman', doc.summary.page_count],
    ['Total Wire', doc.wires.length],
    ['Total Konektor', doc.connectors.length],
    ['Total Material Item', doc.materials.length],
    ['Total Kode & Catatan AI', otherCodes.length],
    ['Item Perlu Cek (needs_review)', needsReviewCount],
    ['Mode Ekstraksi', doc.summary.extraction_mode],
    ['Pass Selesai', (doc.summary.extraction_passes || []).join(' | ') || '-'],
    [],
    ['Catatan:', ...doc.summary.notes],
    [],
    ['Part No', 'Nama Item', 'Sumber', 'Kategori', 'Qty', 'Satuan', 'Keterangan / Status'],
    ...bomSummary.map((item) => [
      item.part_no,
      item.name,
      item.source,
      item.category,
      item.total_qty,
      item.unit,
      item.remarks,
    ]),
  ];
  const wsSummary = XLSX.utils.aoa_to_sheet(summaryHeader);
  XLSX.utils.book_append_sheet(wb, wsSummary, 'Ringkasan');

  const wireSheetData = doc.wires.map((w) => ({
    No: w.no,
    'Color / Type / Size': w.color_type_size,
    Twist: w.twist,
    'From Con': w.from_con,
    'From Terminal': w.from_terminal,
    'From Plating': w.from_plating,
    'From Seal': w.from_seal,
    'To Con': w.to_con,
    'To Terminal': w.to_terminal,
    'To Plating': w.to_plating,
    'To Seal': w.to_seal,
    'Original EN/JP Text': w.raw_text || '',
    Confidence: w.confidence,
    'Source Page': w.source_page,
  }));
  const wsWires = XLSX.utils.json_to_sheet(
    wireSheetData.length > 0 ? wireSheetData : [{ No: '', 'Original EN/JP Text': 'Tidak ada baris' }],
  );
  XLSX.utils.book_append_sheet(wb, wsWires, 'Wire List');

  const connSheetData = doc.connectors.map((c) => ({
    'Con Name': c.con_name,
    Manufacturer: c.manufacturer,
    'Housing Part No': c.housing_part_no,
    'Terminal Part No': c.terminal_part_no,
    'Wire Size': c.wire_size,
    'Harness Seal': c.harness_seal,
    'Retainer / Lock Plate': c.retainer_lock_plate,
    'Sealing Plug': c.sealing_plug,
    Other: c.other,
    Qty: c.qty,
    'Original EN/JP Text': c.raw_text || '',
    Confidence: c.confidence,
    'Source Page': c.source_page,
  }));
  const wsConns = XLSX.utils.json_to_sheet(
    connSheetData.length > 0 ? connSheetData : [{ 'Con Name': '', 'Original EN/JP Text': 'Tidak ada baris' }],
  );
  XLSX.utils.book_append_sheet(wb, wsConns, 'Connector');

  const matSheetData = doc.materials.map((m) => ({
    Category: m.category,
    Name: m.name,
    'Part No': m.part_no,
    Color: m.color,
    Angle: m.angle,
    Count: m.count,
    'Original EN/JP Text': m.raw_text || '',
    Confidence: m.confidence,
    'Source Page': m.source_page,
  }));
  const wsMats = XLSX.utils.json_to_sheet(
    matSheetData.length > 0 ? matSheetData : [{ Category: '', 'Original EN/JP Text': 'Tidak ada baris' }],
  );
  XLSX.utils.book_append_sheet(wb, wsMats, 'Materials');

  const otherSheetData = otherCodes.map((o) => ({
    Code: o.code,
    Category: o.category,
    Label: o.label,
    'Original EN/JP Text': o.raw_text,
    'EN Translation': o.translation_en,
    Confidence: o.confidence,
    'Source Page': o.source_page,
  }));
  const wsOther = XLSX.utils.json_to_sheet(
    otherSheetData.length > 0 ? otherSheetData : [{ Code: '', 'Original EN/JP Text': 'Tidak ada kode tambahan' }],
  );
  XLSX.utils.book_append_sheet(wb, wsOther, 'Kode & Catatan AI');

  const outBytes = XLSX.write(wb, { bookType: 'xlsx', type: 'array' }) as ArrayBuffer;
  const fileName = `${baseName}.xlsx`;
  const blob = new Blob([outBytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  });
  triggerBlobDownload(blob, fileName);
  return fileName;
}

/**
 * Export combined UTF-8 BOM CSV (preserves Kanji/Katakana cleanly when opened in Excel).
 */
export function exportBreakdownCsv(doc: HarnessBreakdownDoc): string {
  const baseName = buildExportBaseName(doc.summary);
  const lines: string[] = [];
  lines.push(
    `# Drawing No,${csvCell(doc.summary.drawing_no)},Rev,${csvCell(doc.summary.rev_no)},Assy,${csvCell(doc.summary.assy_no)}`,
  );
  lines.push('');
  lines.push('[RINGKASAN MATERIAL]');
  lines.push(
    ['Part No', 'Name', 'Source', 'Category', 'Qty', 'Satuan', 'Keterangan / Status'].map(csvCell).join(','),
  );
  aggregateBomSummary(doc).forEach((item) => {
    lines.push(
      [
        item.part_no,
        item.name,
        item.source,
        item.category,
        item.total_qty,
        item.unit,
        item.remarks,
      ]
        .map(csvCell)
        .join(','),
    );
  });
  lines.push('');
  lines.push('[WIRE LIST]');
  lines.push(
    [
      'No',
      'Color/Type/Size',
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
    ]
      .map(csvCell)
      .join(','),
  );
  doc.wires.forEach((w) => {
    lines.push(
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
        .map(csvCell)
        .join(','),
    );
  });
  lines.push('');
  lines.push('[CONNECTORS]');
  lines.push(
    [
      'Con Name',
      'Manufacturer',
      'Housing Part No',
      'Terminal Part No',
      'Wire Size',
      'Harness Seal',
      'Retainer',
      'Sealing Plug',
      'Other',
      'Qty',
      'Original EN/JP Text',
      'Confidence',
      'Page',
    ]
      .map(csvCell)
      .join(','),
  );
  doc.connectors.forEach((c) => {
    lines.push(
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
        .map(csvCell)
        .join(','),
    );
  });
  lines.push('');
  lines.push('[MATERIALS]');
  lines.push(
    ['Category', 'Name', 'Part No', 'Color', 'Angle', 'Count', 'Original EN/JP Text', 'Confidence', 'Page']
      .map(csvCell)
      .join(','),
  );
  doc.materials.forEach((m) => {
    lines.push(
      [
        m.category,
        m.name,
        m.part_no,
        m.color,
        m.angle,
        m.count,
        m.raw_text || '',
        m.confidence,
        m.source_page,
      ]
        .map(csvCell)
        .join(','),
    );
  });
  lines.push('');
  lines.push('[KODE & CATATAN AI]');
  lines.push(
    ['Code', 'Category', 'Label', 'Original EN/JP Text', 'EN Translation', 'Confidence', 'Page']
      .map(csvCell)
      .join(','),
  );
  (doc.other_codes || []).forEach((o) => {
    lines.push(
      [o.code, o.category, o.label, o.raw_text, o.translation_en, o.confidence, o.source_page]
        .map(csvCell)
        .join(','),
    );
  });

  const fileName = `${baseName}.csv`;
  const blob = new Blob([`\uFEFF${lines.join('\n')}`], { type: 'text/csv;charset=utf-8' });
  triggerBlobDownload(blob, fileName);
  return fileName;
}

/**
 * Export full structured specification JSON (summary + wires + connectors + materials + other_codes + topology).
 */
export function exportBreakdownJson(doc: HarnessBreakdownDoc): string {
  const baseName = buildExportBaseName(doc.summary);
  const fileName = `${baseName}.json`;
  const blob = new Blob([JSON.stringify(doc, null, 2)], { type: 'application/json' });
  triggerBlobDownload(blob, fileName);
  return fileName;
}
