import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ClipboardCopy,
  ClipboardPaste,
  Copy,
  FileJson,
  FileSpreadsheet,
  FileText,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import {
  aggregateBomSummary,
  buildExportBaseName,
  countNeedsReview,
  formatAllBomTsv,
  formatConnectorsTsv,
  formatMaterialsTsv,
  formatOtherCodesTsv,
  formatSummaryTsv,
  formatWiresTsv,
  type BreakdownConnectorRow,
  type BreakdownMaterialRow,
  type BreakdownOtherCodeRow,
  type BreakdownWireRow,
  type ConfidenceStatus,
  type HarnessBreakdownDoc,
  type HighlightTarget,
  type MaterialCategory,
  type OtherCodeCategory,
} from '../pipeline/breakdownTypes';
import {
  parsePastedTsv,
  type TsvPasteTarget,
} from '../pipeline/localBreakdownFallback';

type BomSubTab = 'summary' | 'wires' | 'connectors' | 'materials' | 'other_codes';

interface DockBomTabProps {
  doc: HarnessBreakdownDoc | null;
  history: HarnessBreakdownDoc[];
  extractionError?: string | null;
  isProcessing?: boolean;
  onRetryExtraction?: () => void;
  onForceBypass?: () => void;
  onCreateLocalDraft?: () => void;
  onSelectHistoryDoc: (docId: string) => void;
  onDeleteHistoryDoc: (docId: string) => void;
  onUpdateDoc: (nextDoc: HarnessBreakdownDoc) => void;
  highlightTarget: HighlightTarget | null;
  onSelectHighlight: (target: HighlightTarget | null) => void;
  onExportXlsx: () => void;
  onExportCsv: () => void;
  onExportJson: () => void;
}

const MATERIAL_CATEGORIES: Array<{ value: MaterialCategory; label: string }> = [
  { value: 'taping', label: 'taping' },
  { value: 'corrugated_tube', label: 'corrugated_tube' },
  { value: 'tag', label: 'tag' },
  { value: 'cap', label: 'cap' },
  { value: 'seal', label: 'seal' },
  { value: 'clip', label: 'clip' },
  { value: 'other', label: 'other' },
];

const OTHER_CODE_CATEGORIES: Array<{ value: OtherCodeCategory; label: string }> = [
  { value: 'supplier_part', label: 'Part Supplier' },
  { value: 'wire_color_spec', label: 'Warna/AVSS/Twist' },
  { value: 'material_tube', label: 'Tube/COT/Material' },
  { value: 'remark_note', label: 'Remark/Catatan' },
  { value: 'tag_stamp', label: 'Tag/Stamp/Tgl' },
  { value: 'reference_no', label: 'No. Referensi' },
  { value: 'japanese_label', label: 'Label JP/Kanji' },
  { value: 'other', label: 'Lainnya' },
];

const CONFIDENCE_OPTIONS: Array<{ value: ConfidenceStatus; label: string }> = [
  { value: 'high', label: 'OK' },
  { value: 'medium', label: 'Sedang' },
  { value: 'needs_review', label: 'Perlu Cek' },
];

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.focus();
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

export function DockBomTab({
  doc,
  history,
  extractionError = null,
  isProcessing = false,
  onRetryExtraction,
  onForceBypass,
  onCreateLocalDraft,
  onSelectHistoryDoc,
  onDeleteHistoryDoc,
  onUpdateDoc,
  highlightTarget,
  onSelectHighlight,
  onExportXlsx,
  onExportCsv,
  onExportJson,
}: DockBomTabProps) {
  const [subTab, setSubTab] = useState<BomSubTab>('summary');
  const [searchQuery, setSearchQuery] = useState('');
  const [connectorFilter, setConnectorFilter] = useState('');
  const [partFilter, setPartFilter] = useState('');
  const [otherCategoryFilter, setOtherCategoryFilter] = useState('');
  const [onlyNeedsReview, setOnlyNeedsReview] = useState(false);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showPastePanel, setShowPastePanel] = useState(false);
  const [pasteTarget, setPasteTarget] = useState<TsvPasteTarget>('materials');
  const [pasteText, setPasteText] = useState('');
  const [pasteMode, setPasteMode] = useState<'append' | 'replace'>('append');
  const [pasteNotice, setPasteNotice] = useState<string | null>(null);

  const flashCopied = (key: string) => {
    setCopiedId(key);
    window.setTimeout(() => {
      setCopiedId((prev) => (prev === key ? null : prev));
    }, 1600);
  };

  const handleCopy = async (text: string, key: string) => {
    const ok = await copyTextSafe(text);
    if (ok) flashCopied(key);
  };

  const needsReviewTotal = useMemo(() => countNeedsReview(doc), [doc]);
  const aggregatedSummary = useMemo(() => (doc ? aggregateBomSummary(doc) : []), [doc]);
  const otherCodes = doc?.other_codes || [];

  const connectorOptions = useMemo(() => {
    if (!doc) return [];
    const set = new Set<string>();
    doc.connectors.forEach((c) => {
      if (c.con_name) set.add(c.con_name);
    });
    doc.wires.forEach((w) => {
      if (w.from_con) set.add(w.from_con);
      if (w.to_con) set.add(w.to_con);
    });
    return Array.from(set).sort();
  }, [doc]);

  const partOptions = useMemo(() => {
    if (!doc) return [];
    const set = new Set<string>();
    doc.connectors.forEach((c) => {
      if (c.housing_part_no && c.housing_part_no !== '-' && c.housing_part_no !== 'needs_review') {
        set.add(c.housing_part_no);
      }
      if (c.terminal_part_no && c.terminal_part_no !== '-' && c.terminal_part_no !== 'needs_review') {
        set.add(c.terminal_part_no);
      }
    });
    doc.materials.forEach((m) => {
      if (m.part_no && m.part_no !== '-' && m.part_no !== 'needs_review') {
        set.add(m.part_no);
      }
    });
    return Array.from(set).sort();
  }, [doc]);

  const q = searchQuery.trim().toLowerCase();
  const cf = connectorFilter.trim().toLowerCase();
  const pf = partFilter.trim().toLowerCase();
  const ocf = otherCategoryFilter.trim().toLowerCase();

  const filteredSummary = useMemo(() => {
    return aggregatedSummary.filter((item) => {
      if (onlyNeedsReview && !item.needs_review) return false;
      if (pf && item.part_no.toLowerCase() !== pf) return false;
      if (cf && !item.name.toLowerCase().includes(cf)) return false;
      if (q) {
        const hay = `${item.part_no} ${item.name} ${item.category} ${item.source}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [aggregatedSummary, onlyNeedsReview, pf, cf, q]);

  const filteredWires = useMemo(() => {
    if (!doc) return [];
    return doc.wires.filter((w) => {
      if (onlyNeedsReview && w.confidence !== 'needs_review') return false;
      if (cf && w.from_con.toLowerCase() !== cf && w.to_con.toLowerCase() !== cf) {
        return false;
      }
      if (q) {
        const hay = `${w.no} ${w.color_type_size} ${w.from_con} ${w.to_con} ${w.from_terminal} ${w.to_terminal} ${w.twist} ${w.raw_text || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [doc, onlyNeedsReview, cf, q]);

  const filteredConnectors = useMemo(() => {
    if (!doc) return [];
    return doc.connectors.filter((c) => {
      if (onlyNeedsReview && c.confidence !== 'needs_review') return false;
      if (cf && c.con_name.toLowerCase() !== cf) return false;
      if (pf && c.housing_part_no.toLowerCase() !== pf && c.terminal_part_no.toLowerCase() !== pf) {
        return false;
      }
      if (q) {
        const hay = `${c.con_name} ${c.manufacturer} ${c.housing_part_no} ${c.terminal_part_no} ${c.wire_size} ${c.harness_seal} ${c.retainer_lock_plate} ${c.sealing_plug} ${c.other} ${c.raw_text || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [doc, onlyNeedsReview, cf, pf, q]);

  const filteredMaterials = useMemo(() => {
    if (!doc) return [];
    return doc.materials.filter((m) => {
      if (onlyNeedsReview && m.confidence !== 'needs_review') return false;
      if (pf && m.part_no.toLowerCase() !== pf) return false;
      if (q) {
        const hay = `${m.category} ${m.name} ${m.part_no} ${m.color} ${m.angle} ${m.raw_text || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [doc, onlyNeedsReview, pf, q]);

  const filteredOtherCodes = useMemo(() => {
    return otherCodes.filter((o) => {
      if (onlyNeedsReview && o.confidence !== 'needs_review') return false;
      if (ocf && o.category.toLowerCase() !== ocf) return false;
      if (q) {
        const hay = `${o.code} ${o.category} ${o.label} ${o.raw_text} ${o.translation_en}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [otherCodes, onlyNeedsReview, ocf, q]);

  // Non-blocking notice when AI Vision failed and no doc is loaded yet
  if (extractionError && !doc) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 px-6 py-7 text-center">
        <AlertTriangle className="h-6 w-6 text-amber-400" />
        <div className="space-y-1">
          <p className="text-sm font-semibold text-white">AI Vision sedang tidak tersedia</p>
          <p className="max-w-lg text-xs leading-relaxed text-amber-100">{extractionError}</p>
          <p className="text-[11px] text-slate-300">
            Anda tetap dapat melanjutkan dengan Mode Lokal (draf Partlist + Paste TSV + edit inline) dan mengekspor XLSX/CSV/GLB/MP4.
          </p>
        </div>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onCreateLocalDraft && (
            <button
              type="button"
              onClick={onCreateLocalDraft}
              className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Buka Draf Lokal &amp; Paste TSV</span>
            </button>
          )}
          {onRetryExtraction && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={onRetryExtraction}
              className="flex items-center gap-1.5 rounded-md border border-white/15 bg-white/[0.08] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-white/[0.15] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isProcessing ? 'animate-spin' : ''}`} />
              <span>Coba Ekstrak Ulang</span>
            </button>
          )}
          {onForceBypass && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={onForceBypass}
              className="rounded-md border border-amber-400/40 bg-amber-500/20 px-3 py-1.5 text-xs font-semibold text-amber-100 hover:bg-amber-500/30 disabled:opacity-50"
            >
              Paksa Proses
            </button>
          )}
          {history.length > 0 && (
            <button
              type="button"
              onClick={() => onSelectHistoryDoc(history[0].summary.doc_id)}
              className="rounded-md border border-white/15 bg-white/[0.06] px-3 py-1.5 text-xs text-slate-200 hover:bg-white/[0.12]"
            >
              Muat Riwayat Terakhir ({history[0].summary.drawing_no})
            </button>
          )}
        </div>
      </div>
    );
  }

  if (!doc) {
    return (
      <div className="flex flex-col items-center justify-center gap-3 py-8 text-center">
        <p className="text-sm font-medium text-white">Belum ada dokumen Wire Harness aktif</p>
        <p className="max-w-md text-xs text-slate-400">
          Unggah PDF/gambar drawing untuk membuat draf otomatis (AI Vision bila tersedia, atau Mode Lokal PDF.js), atau mulai langsung dengan draf &amp; Paste TSV.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-2">
          {onCreateLocalDraft && (
            <button
              type="button"
              onClick={onCreateLocalDraft}
              className="flex items-center gap-1.5 rounded-md bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              <ClipboardPaste className="h-3.5 w-3.5" />
              <span>Buat Draf &amp; Paste TSV</span>
            </button>
          )}
          {onRetryExtraction && (
            <button
              type="button"
              disabled={isProcessing}
              onClick={onRetryExtraction}
              className="flex items-center gap-1.5 rounded-md bg-blue-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-blue-500 disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${isProcessing ? 'animate-spin' : ''}`} />
              <span>{isProcessing ? 'Mengekstrak...' : 'Ekstrak BOM'}</span>
            </button>
          )}
        </div>
        {history.length > 0 && (
          <div className="mt-1 flex flex-wrap items-center justify-center gap-2">
            <span className="text-[11px] text-slate-500">Riwayat tersimpan:</span>
            {history.slice(0, 5).map((item) => (
              <button
                key={item.summary.doc_id}
                type="button"
                onClick={() => onSelectHistoryDoc(item.summary.doc_id)}
                className="rounded-md border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] text-slate-200 hover:bg-white/[0.1]"
              >
                {item.summary.drawing_no} · {item.summary.rev_no}
              </button>
            ))}
          </div>
        )}
      </div>
    );
  }

  const updateSummaryField = (field: 'drawing_no' | 'assy_no' | 'rev_no', value: string) => {
    onUpdateDoc({
      ...doc,
      summary: {
        ...doc.summary,
        [field]: value,
        updated_at: new Date().toISOString(),
      },
    });
  };

  const updateWireField = <K extends keyof BreakdownWireRow>(
    id: string,
    field: K,
    value: BreakdownWireRow[K],
  ) => {
    onUpdateDoc({
      ...doc,
      wires: doc.wires.map((w) => (w.id === id ? { ...w, [field]: value } : w)),
    });
  };

  const addWireRow = () => {
    const nextNo = String(doc.wires.length + 1);
    const firstCon = doc.connectors[0]?.con_name || '';
    const nextRow: BreakdownWireRow = {
      id: `w_${Date.now()}`,
      no: nextNo,
      color_type_size: 'needs_review',
      twist: '-',
      from_con: firstCon || 'needs_review',
      from_terminal: '-',
      from_plating: '-',
      from_seal: '-',
      to_con: doc.connectors[1]?.con_name || 'needs_review',
      to_terminal: '-',
      to_plating: '-',
      to_seal: '-',
      raw_text: '',
      confidence: 'needs_review',
      source_page: 1,
    };
    onUpdateDoc({ ...doc, wires: [...doc.wires, nextRow] });
  };

  const deleteWireRow = (id: string) => {
    onUpdateDoc({ ...doc, wires: doc.wires.filter((w) => w.id !== id) });
  };

  const updateConnectorField = <K extends keyof BreakdownConnectorRow>(
    id: string,
    field: K,
    value: BreakdownConnectorRow[K],
  ) => {
    const oldConn = doc.connectors.find((c) => c.id === id);
    const nextConnectors = doc.connectors.map((c) =>
      c.id === id ? { ...c, [field]: value } : c,
    );

    if (field === 'con_name' && oldConn && typeof value === 'string') {
      const oldCode = oldConn.con_name;
      const newCode = value.trim() || oldCode;
      onUpdateDoc({
        ...doc,
        connectors: nextConnectors,
        topology: {
          ...doc.topology,
          branches: doc.topology.branches.map((b) =>
            b.connector_code === oldCode ? { ...b, connector_code: newCode, to_node_id: newCode } : b,
          ),
          connectors_pos: doc.topology.connectors_pos.map((cp) =>
            cp.code === oldCode ? { ...cp, code: newCode } : cp,
          ),
        },
      });
      return;
    }

    onUpdateDoc({ ...doc, connectors: nextConnectors });
  };

  const addConnectorRow = () => {
    const code = `CON_NEW_${doc.connectors.length + 1}`;
    const nextRow: BreakdownConnectorRow = {
      id: `c_${Date.now()}`,
      con_name: code,
      manufacturer: '-',
      housing_part_no: 'needs_review',
      terminal_part_no: '-',
      wire_size: '-',
      harness_seal: '-',
      retainer_lock_plate: '-',
      sealing_plug: '-',
      other: '-',
      qty: 1,
      raw_text: '',
      confidence: 'needs_review',
      source_page: 1,
    };
    onUpdateDoc({
      ...doc,
      connectors: [...doc.connectors, nextRow],
      topology: {
        ...doc.topology,
        connectors_pos: [
          ...doc.topology.connectors_pos,
          { code, label: code, side: 'top', x_mm: 500, y_mm: 180, z_mm: 80 },
        ],
      },
    });
  };

  const deleteConnectorRow = (id: string) => {
    const target = doc.connectors.find((c) => c.id === id);
    onUpdateDoc({
      ...doc,
      connectors: doc.connectors.filter((c) => c.id !== id),
      topology: target
        ? {
            ...doc.topology,
            connectors_pos: doc.topology.connectors_pos.filter((cp) => cp.code !== target.con_name),
          }
        : doc.topology,
    });
  };

  const updateMaterialField = <K extends keyof BreakdownMaterialRow>(
    id: string,
    field: K,
    value: BreakdownMaterialRow[K],
  ) => {
    onUpdateDoc({
      ...doc,
      materials: doc.materials.map((m) => (m.id === id ? { ...m, [field]: value } : m)),
    });
  };

  const addMaterialRow = () => {
    const nextRow: BreakdownMaterialRow = {
      id: `m_${Date.now()}`,
      category: 'taping',
      name: 'Material Baru',
      part_no: 'needs_review',
      color: '-',
      angle: '-',
      count: 1,
      raw_text: '',
      confidence: 'needs_review',
      source_page: 1,
    };
    onUpdateDoc({ ...doc, materials: [...doc.materials, nextRow] });
  };

  const deleteMaterialRow = (id: string) => {
    onUpdateDoc({ ...doc, materials: doc.materials.filter((m) => m.id !== id) });
  };

  const updateOtherCodeField = <K extends keyof BreakdownOtherCodeRow>(
    id: string,
    field: K,
    value: BreakdownOtherCodeRow[K],
  ) => {
    onUpdateDoc({
      ...doc,
      other_codes: otherCodes.map((o) => (o.id === id ? { ...o, [field]: value } : o)),
    });
  };

  const addOtherCodeRow = () => {
    const nextRow: BreakdownOtherCodeRow = {
      id: `oc_${Date.now()}`,
      code: '',
      category: 'other',
      label: 'Catatan / Kode Baru',
      raw_text: '',
      translation_en: '',
      source_page: 1,
      confidence: 'needs_review',
    };
    onUpdateDoc({ ...doc, other_codes: [...otherCodes, nextRow] });
  };

  const deleteOtherCodeRow = (id: string) => {
    onUpdateDoc({ ...doc, other_codes: otherCodes.filter((o) => o.id !== id) });
  };

  const updateBranchTopology = (
    branchId: string,
    field: 'length_mm' | 'angle_deg',
    numValue: number,
  ) => {
    if (!Number.isFinite(numValue)) return;
    onUpdateDoc({
      ...doc,
      topology: {
        ...doc.topology,
        branches: doc.topology.branches.map((b) =>
          b.id === branchId
            ? {
                ...b,
                [field]:
                  field === 'length_mm'
                    ? Math.max(40, Math.min(5000, Math.round(numValue)))
                    : Math.max(-175, Math.min(175, Math.round(numValue))),
              }
            : b,
        ),
      },
    });
  };

  const handleCopyActiveTab = () => {
    if (subTab === 'summary') return handleCopy(formatSummaryTsv(doc), 'copy-tab');
    if (subTab === 'wires') return handleCopy(formatWiresTsv(doc.wires), 'copy-tab');
    if (subTab === 'connectors') return handleCopy(formatConnectorsTsv(doc.connectors), 'copy-tab');
    if (subTab === 'materials') return handleCopy(formatMaterialsTsv(doc.materials), 'copy-tab');
    return handleCopy(formatOtherCodesTsv(otherCodes), 'copy-tab');
  };

  const highlightWire = (w: BreakdownWireRow) => {
    const branchIds = doc.topology.branches
      .filter((b) => b.connector_code === w.from_con || b.connector_code === w.to_con)
      .map((b) => b.id);
    onSelectHighlight({
      connectors: [w.from_con, w.to_con].filter(Boolean),
      branchIds,
      materialTargetIds: [],
      label: `Wire #${w.no} (${w.from_con} → ${w.to_con})`,
    });
  };

  const highlightConnector = (c: BreakdownConnectorRow) => {
    const branchIds = doc.topology.branches
      .filter((b) => b.connector_code === c.con_name)
      .map((b) => b.id);
    onSelectHighlight({
      connectors: [c.con_name],
      branchIds,
      materialTargetIds: [],
      label: `Konektor ${c.con_name}`,
    });
  };

  const highlightMaterial = (m: BreakdownMaterialRow) => {
    const matchCategory = m.category === 'corrugated_tube' ? 'corrugated_tube' : 'taping';
    const targetIds = doc.topology.taping_markers
      .filter((tm) => tm.category === matchCategory)
      .map((tm) => tm.target_id);
    onSelectHighlight({
      connectors: [],
      branchIds: targetIds,
      materialTargetIds: targetIds,
      label: `${m.name}`,
    });
  };

  const handleOpenPastePanel = () => {
    setPasteTarget(subTab);
    setPasteNotice(null);
    setShowPastePanel((prev) => !prev);
  };

  const handleImportPastedTsv = () => {
    const existingLen =
      pasteTarget === 'wires'
        ? doc.wires.length
        : pasteTarget === 'connectors'
          ? doc.connectors.length
          : pasteTarget === 'materials'
            ? doc.materials.length
            : pasteTarget === 'other_codes'
              ? otherCodes.length
              : doc.materials.length;

    const parsed = parsePastedTsv(pasteText, pasteTarget, existingLen);
    if (parsed.addedCount === 0) {
      setPasteNotice('Tidak ada baris valid terdeteksi. Pastikan tiap baris dipisah Tab / ; / ,.');
      return;
    }

    const nextWires =
      pasteTarget === 'wires'
        ? pasteMode === 'replace'
          ? parsed.wires
          : [...doc.wires, ...parsed.wires]
        : pasteTarget === 'summary' && parsed.wires.length > 0
          ? pasteMode === 'replace'
            ? parsed.wires
            : [...doc.wires, ...parsed.wires]
          : doc.wires;

    const nextConnectors =
      pasteTarget === 'connectors'
        ? pasteMode === 'replace'
          ? parsed.connectors
          : [...doc.connectors, ...parsed.connectors]
        : pasteTarget === 'summary' && parsed.connectors.length > 0
          ? pasteMode === 'replace'
            ? parsed.connectors
            : [...doc.connectors, ...parsed.connectors]
          : doc.connectors;

    const nextMaterials =
      pasteTarget === 'materials'
        ? pasteMode === 'replace'
          ? parsed.materials
          : [...doc.materials, ...parsed.materials]
        : pasteTarget === 'summary' && parsed.materials.length > 0
          ? pasteMode === 'replace'
            ? parsed.materials
            : [...doc.materials, ...parsed.materials]
          : doc.materials;

    const nextOtherCodes =
      pasteTarget === 'other_codes'
        ? pasteMode === 'replace'
          ? parsed.otherCodes
          : [...otherCodes, ...parsed.otherCodes]
        : otherCodes;

    // Sync any newly added connector names into 3D topology connectors_pos
    const knownCodes = new Set(doc.topology.connectors_pos.map((cp) => cp.code));
    const addedConnPos = nextConnectors
      .filter((c) => c.con_name && !knownCodes.has(c.con_name))
      .map((c, idx) => ({
        code: c.con_name,
        label: c.con_name,
        side: (idx % 2 === 0 ? 'top' : 'bottom') as 'top' | 'bottom',
        x_mm: 240 + idx * 160,
        y_mm: idx % 2 === 0 ? 180 : -180,
        z_mm: 0,
      }));

    onUpdateDoc({
      ...doc,
      wires: nextWires,
      connectors: nextConnectors,
      materials: nextMaterials,
      other_codes: nextOtherCodes,
      topology:
        addedConnPos.length > 0
          ? {
              ...doc.topology,
              connectors_pos: [...doc.topology.connectors_pos, ...addedConnPos],
            }
          : doc.topology,
    });

    setPasteText('');
    setPasteNotice(`${parsed.addedCount} baris berhasil diimpor dan siap diekspor ke XLSX/CSV.`);
    setSubTab(pasteTarget);
    window.setTimeout(() => setPasteNotice(null), 4000);
  };

  const pasteFormatHints: Record<TsvPasteTarget, string> = {
    summary: 'Format: Part No ⇥ Nama Item ⇥ Kategori ⇥ Qty ⇥ Satuan ⇥ Keterangan',
    wires: 'Format: No ⇥ Color/Type/Size ⇥ Twist ⇥ From Con ⇥ From Term ... atau ringkas: Spec ⇥ From ⇥ To',
    connectors: 'Format: Con Name ⇥ Manufacturer ⇥ Housing Part No ⇥ Terminal ⇥ Wire Size ⇥ Seal ⇥ Retainer ⇥ Plug ⇥ Other ⇥ Qty',
    materials: 'Format: Category ⇥ Name ⇥ Part No ⇥ Color ⇥ Angle ⇥ Qty',
    other_codes: 'Format: Code ⇥ Category ⇥ Label ⇥ Raw EN/JP Text ⇥ EN Translation',
  };

  const baseExportName = buildExportBaseName(doc.summary);
  const cellInputCls =
    'w-full min-w-[74px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-slate-100 focus:border-blue-500/60 focus:bg-[#0E1116] focus:outline-none';

  return (
    <div className="space-y-2.5 text-xs">
      {/* Non-blocking local-mode / partial pass notice with optional Paste TSV & Retry */}
      {(extractionError || doc.summary.extraction_warning) && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-100">
          <span className="min-w-0 flex-1 leading-snug">
            {extractionError || doc.summary.extraction_warning}
          </span>
          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleOpenPastePanel}
              className="flex items-center gap-1 rounded border border-emerald-400/40 bg-emerald-500/15 px-2 py-0.5 font-medium text-emerald-100 hover:bg-emerald-500/25 whitespace-nowrap"
            >
              <ClipboardPaste className="h-3 w-3" />
              <span>Paste TSV</span>
            </button>
            {onRetryExtraction && (
              <button
                type="button"
                onClick={onRetryExtraction}
                className="flex items-center gap-1 rounded border border-amber-400/40 px-2 py-0.5 font-medium text-amber-100 hover:bg-amber-500/20 whitespace-nowrap"
              >
                <RefreshCw className="h-3 w-3" />
                <span>Ulangi AI Vision</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Document identity bar & History switcher + Copy All / Export Pack */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/10 pb-2">
        <div className="flex flex-wrap items-center gap-2">
          {history.length > 0 && (
            <div className="flex items-center gap-1">
              <select
                aria-label="Pilih riwayat dokumen"
                value={doc.summary.doc_id}
                onChange={(e) => onSelectHistoryDoc(e.target.value)}
                className="max-w-[210px] rounded border border-white/12 bg-[#0E1116] px-2 py-1 text-[11px] text-slate-100 focus:border-blue-500 focus:outline-none"
              >
                {history.map((item) => (
                  <option key={item.summary.doc_id} value={item.summary.doc_id}>
                    {item.summary.drawing_no} · {item.summary.rev_no} ({item.wires.length} kabel)
                  </option>
                ))}
              </select>
              {history.length > 1 && (
                <button
                  type="button"
                  title="Hapus snapshot dokumen ini"
                  onClick={() => onDeleteHistoryDoc(doc.summary.doc_id)}
                  className="rounded border border-white/10 p-1 text-slate-400 hover:bg-red-500/15 hover:text-red-300"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              )}
            </div>
          )}

          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <span>DWG:</span>
            <input
              type="text"
              value={doc.summary.drawing_no}
              onChange={(e) => updateSummaryField('drawing_no', e.target.value)}
              className="w-28 rounded border border-white/10 bg-[#0E1116] px-1.5 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
            />
            <span>REV:</span>
            <input
              type="text"
              value={doc.summary.rev_no}
              onChange={(e) => updateSummaryField('rev_no', e.target.value)}
              className="w-12 rounded border border-white/10 bg-[#0E1116] px-1.5 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
            />
            <span className="hidden xl:inline">ASSY:</span>
            <input
              type="text"
              placeholder="-"
              value={doc.summary.assy_no}
              onChange={(e) => updateSummaryField('assy_no', e.target.value)}
              className="hidden xl:inline-block w-24 rounded border border-white/10 bg-[#0E1116] px-1.5 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          {highlightTarget && (
            <button
              type="button"
              onClick={() => onSelectHighlight(null)}
              className="flex items-center gap-1 rounded border border-amber-500/40 bg-amber-500/15 px-2 py-1 text-[11px] font-medium text-amber-200 hover:bg-amber-500/25 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset Sorotan</span>
            </button>
          )}
          <button
            type="button"
            onClick={handleOpenPastePanel}
            title="Tempel baris Partlist dari Excel / Google Sheets / OCR (TSV atau CSV)"
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
              showPastePanel
                ? 'border-emerald-400/60 bg-emerald-600/25 text-emerald-100'
                : 'border-white/12 bg-white/[0.06] text-slate-100 hover:bg-white/[0.12]'
            }`}
          >
            <ClipboardPaste className="h-3 w-3" />
            <span>Paste TSV</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopyActiveTab()}
            title="Salin seluruh baris di tab aktif (format TSV untuk Excel / Sheets)"
            className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-slate-100 hover:bg-white/[0.12] whitespace-nowrap"
          >
            {copiedId === 'copy-tab' ? (
              <Check className="h-3 w-3 text-emerald-400" />
            ) : (
              <Copy className="h-3 w-3" />
            )}
            <span>{copiedId === 'copy-tab' ? 'Tab Tersalin' : 'Salin Tab'}</span>
          </button>
          <button
            type="button"
            onClick={() => void handleCopy(formatAllBomTsv(doc), 'copy-all')}
            title="Salin SEMUA tabel BOM, Wire List, Konektor, Material & Kode AI (TSV)"
            className="flex items-center gap-1 rounded bg-blue-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-blue-500 whitespace-nowrap"
          >
            {copiedId === 'copy-all' ? (
              <Check className="h-3 w-3" />
            ) : (
              <ClipboardCopy className="h-3 w-3" />
            )}
            <span>{copiedId === 'copy-all' ? 'Semua Tersalin!' : 'Salin Semua'}</span>
          </button>
          <button
            type="button"
            onClick={onExportXlsx}
            title={`Unduh ${baseExportName}.xlsx (5 sheet lengkap)`}
            className="flex items-center gap-1 rounded bg-emerald-600/90 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 whitespace-nowrap"
          >
            <FileSpreadsheet className="h-3 w-3" />
            <span>XLSX</span>
          </button>
          <button
            type="button"
            onClick={onExportCsv}
            title={`Unduh ${baseExportName}.csv (UTF-8 BOM untuk Excel/Kanji)`}
            className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-slate-100 hover:bg-white/[0.12] whitespace-nowrap"
          >
            <FileText className="h-3 w-3" />
            <span>CSV</span>
          </button>
          <button
            type="button"
            onClick={onExportJson}
            title={`Unduh ${baseExportName}.json`}
            className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-1 text-[11px] font-medium text-slate-100 hover:bg-white/[0.12] whitespace-nowrap"
          >
            <FileJson className="h-3 w-3" />
            <span>JSON</span>
          </button>
        </div>
      </div>

      {/* Inline Paste TSV / CSV Panel */}
      {showPastePanel && (
        <div className="space-y-2 rounded-lg border border-emerald-500/35 bg-[#0E1116] p-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2 text-[11px]">
              <span className="font-semibold text-emerald-300">Paste TSV / CSV ke Partlist</span>
              <select
                aria-label="Target tabel paste TSV"
                value={pasteTarget}
                onChange={(e) => setPasteTarget(e.target.value as TsvPasteTarget)}
                className="rounded border border-white/12 bg-[#141820] px-2 py-0.5 text-[11px] text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="summary">Ringkasan Material</option>
                <option value="wires">From-To Wire List</option>
                <option value="connectors">Connector &amp; Part No</option>
                <option value="materials">Taping &amp; Tube</option>
                <option value="other_codes">Kode &amp; Catatan AI</option>
              </select>
              <select
                aria-label="Mode impor TSV"
                value={pasteMode}
                onChange={(e) => setPasteMode(e.target.value as 'append' | 'replace')}
                className="rounded border border-white/12 bg-[#141820] px-2 py-0.5 text-[11px] text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="append">Tambahkan baris</option>
                <option value="replace">Ganti isi tabel ini</option>
              </select>
            </div>
            <button
              type="button"
              onClick={() => setShowPastePanel(false)}
              aria-label="Tutup panel Paste TSV"
              className="rounded p-0.5 text-slate-400 hover:bg-white/[0.08] hover:text-white"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <p className="text-[10px] text-slate-400">{pasteFormatHints[pasteTarget]}</p>
          <textarea
            value={pasteText}
            onChange={(e) => setPasteText(e.target.value)}
            rows={4}
            placeholder="Tempel baris dari Excel, Google Sheets, atau hasil OCR di sini (pisah Tab, ;, atau ,)..."
            className="w-full rounded border border-white/12 bg-[#141820] px-2.5 py-1.5 font-mono-num text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-emerald-300">{pasteNotice || ''}</span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setPasteText('')}
                className="rounded border border-white/12 px-2.5 py-1 text-[11px] text-slate-300 hover:bg-white/[0.08]"
              >
                Bersihkan
              </button>
              <button
                type="button"
                onClick={handleImportPastedTsv}
                disabled={!pasteText.trim()}
                className="rounded bg-emerald-600 px-3 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500 disabled:opacity-40"
              >
                Impor Baris TSV
              </button>
            </div>
          </div>
        </div>
      )}

      {/* 5 Sub-tabs + Search/Filters + Perlu Cek toggle */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-1">
          {(
            [
              { id: 'summary', label: `Ringkasan (${aggregatedSummary.length})` },
              { id: 'wires', label: `From-To Wire (${doc.wires.length})` },
              { id: 'connectors', label: `Connector (${doc.connectors.length})` },
              { id: 'materials', label: `Taping & Tube (${doc.materials.length})` },
              { id: 'other_codes', label: `Kode & Catatan AI (${otherCodes.length})` },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setSubTab(tab.id)}
              className={`rounded px-2.5 py-1 text-[11px] font-medium transition-colors whitespace-nowrap ${
                subTab === tab.id
                  ? 'bg-white/[0.14] text-white'
                  : 'text-slate-400 hover:bg-white/[0.05] hover:text-white'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2 h-3 w-3 -translate-y-1/2 text-slate-500" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Cari EN/JP, part, kode..."
              className="w-40 rounded border border-white/10 bg-[#0E1116] py-1 pr-2 pl-6 text-[11px] text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
            />
          </div>
          {subTab === 'other_codes' ? (
            <select
              aria-label="Filter kategori kode AI"
              value={otherCategoryFilter}
              onChange={(e) => setOtherCategoryFilter(e.target.value)}
              className="rounded border border-white/10 bg-[#0E1116] px-1.5 py-1 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
            >
              <option value="">Semua Kategori</option>
              {OTHER_CODE_CATEGORIES.map((cat) => (
                <option key={cat.value} value={cat.value}>
                  {cat.label}
                </option>
              ))}
            </select>
          ) : (
            <>
              <select
                aria-label="Filter konektor"
                value={connectorFilter}
                onChange={(e) => setConnectorFilter(e.target.value)}
                className="rounded border border-white/10 bg-[#0E1116] px-1.5 py-1 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
              >
                <option value="">Semua Konektor</option>
                {connectorOptions.map((code) => (
                  <option key={code} value={code}>
                    {code}
                  </option>
                ))}
              </select>
              {partOptions.length > 0 && (
                <select
                  aria-label="Filter part number"
                  value={partFilter}
                  onChange={(e) => setPartFilter(e.target.value)}
                  className="rounded border border-white/10 bg-[#0E1116] px-1.5 py-1 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
                >
                  <option value="">Semua Part No</option>
                  {partOptions.map((pn) => (
                    <option key={pn} value={pn}>
                      {pn}
                    </option>
                  ))}
                </select>
              )}
            </>
          )}
          <button
            type="button"
            onClick={() => setOnlyNeedsReview((prev) => !prev)}
            className={`flex items-center gap-1 rounded border px-2 py-1 text-[11px] font-medium whitespace-nowrap ${
              onlyNeedsReview
                ? 'border-amber-500/60 bg-amber-500/20 text-amber-200'
                : needsReviewTotal > 0
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-300 hover:bg-amber-500/20'
                  : 'border-white/10 bg-white/[0.04] text-emerald-300'
            }`}
          >
            {needsReviewTotal > 0 ? (
              <AlertTriangle className="h-3 w-3" />
            ) : (
              <CheckCircle2 className="h-3 w-3" />
            )}
            <span className="font-mono-num">Perlu Cek: {needsReviewTotal}</span>
          </button>
        </div>
      </div>

      {/* Sub-tab 1: Ringkasan Material */}
      {subTab === 'summary' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-slate-400">
            <span>
              Total Wire: <strong className="font-mono-num text-white">{doc.wires.length}</strong>
            </span>
            <span>·</span>
            <span>
              Konektor: <strong className="font-mono-num text-white">{doc.connectors.length}</strong>
            </span>
            <span>·</span>
            <span>
              Kode AI: <strong className="font-mono-num text-white">{otherCodes.length}</strong>
            </span>
            <span>·</span>
            <span>
              Halaman: <strong className="font-mono-num text-white">{doc.summary.page_count}</strong>
            </span>
            <span>·</span>
            <span>
              Ekspor: <strong className="font-mono-num text-blue-300">{baseExportName}.*</strong>
            </span>
            <span>·</span>
            <span
              className={
                doc.summary.extraction_mode === 'local_fallback'
                  ? 'text-amber-300'
                  : 'text-emerald-300'
              }
            >
              {doc.summary.extraction_mode === 'gemini_vision'
                ? 'AI Vision 4-Pass (EN/JP)'
                : doc.summary.extraction_mode === 'external_api'
                  ? 'API Eksternal'
                  : 'Mode Lokal (PDF.js + Draf)'}
            </span>
          </div>

          <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-3">
            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116] lg:col-span-2">
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="border-b border-white/10 bg-[#181C24] text-slate-400">
                  <tr>
                    <th className="px-2.5 py-1.5 font-medium">Part No</th>
                    <th className="px-2.5 py-1.5 font-medium">Nama Item</th>
                    <th className="px-2.5 py-1.5 font-medium">Kategori</th>
                    <th className="px-2.5 py-1.5 text-right font-medium">Qty</th>
                    <th className="px-2.5 py-1.5 font-medium">Satuan</th>
                    <th className="px-2.5 py-1.5 font-medium">Keterangan / Status</th>
                    <th className="px-1.5 py-1.5" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {filteredSummary.map((item) => (
                    <tr
                      key={item.key}
                      onClick={() => {
                        if (item.source === 'connector') {
                          const found = doc.connectors.find(
                            (c) =>
                              c.housing_part_no === item.part_no ||
                              c.terminal_part_no === item.part_no ||
                              c.retainer_lock_plate === item.part_no ||
                              c.sealing_plug === item.part_no ||
                              item.name.includes(c.con_name),
                          );
                          if (found) highlightConnector(found);
                        } else if (item.source === 'material') {
                          const found = doc.materials.find((m) => m.name === item.name);
                          if (found) highlightMaterial(found);
                        } else {
                          const found = doc.wires.find((w) => w.color_type_size === item.part_no);
                          if (found) highlightWire(found);
                        }
                      }}
                      className="cursor-pointer transition-colors hover:bg-blue-500/10"
                    >
                      <td className="px-2.5 py-1 font-mono-num text-slate-100">{item.part_no}</td>
                      <td className="px-2.5 py-1 text-slate-200">{item.name}</td>
                      <td className="px-2.5 py-1 text-slate-400">{item.category}</td>
                      <td className="px-2.5 py-1 text-right font-mono-num text-white">
                        {item.total_qty}
                      </td>
                      <td className="px-2.5 py-1 text-slate-400 whitespace-nowrap">{item.unit}</td>
                      <td className="px-2.5 py-1 max-w-[180px] truncate" title={item.remarks}>
                        <span className={item.needs_review ? 'text-amber-300' : 'text-emerald-400'}>
                          {item.remarks}
                        </span>
                      </td>
                      <td className="px-1.5 py-1" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Salin baris"
                          onClick={() =>
                            void handleCopy(
                              `${item.part_no}\t${item.name}\t${item.category}\t${item.total_qty}\t${item.unit}\t${item.remarks}`,
                              item.key,
                            )
                          }
                          className="rounded p-0.5 text-slate-500 hover:bg-white/[0.08] hover:text-white"
                        >
                          {copiedId === item.key ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                      </td>
                    </tr>
                  ))}
                  {filteredSummary.length === 0 && (
                    <tr>
                      <td colSpan={7} className="px-2.5 py-4 text-center text-slate-500">
                        Tidak ada item yang cocok dengan filter.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>

            <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116]">
              <div className="border-b border-white/10 bg-[#181C24] px-2.5 py-1.5 text-[11px] font-medium text-slate-300">
                Topologi Cabang 3D (Edit Live)
              </div>
              <table className="w-full border-collapse text-left text-[11px]">
                <thead className="border-b border-white/[0.06] text-slate-500">
                  <tr>
                    <th className="px-2 py-1 font-normal">Cabang</th>
                    <th className="px-2 py-1 font-normal">mm</th>
                    <th className="px-2 py-1 font-normal">Sudut°</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-white/[0.06]">
                  {doc.topology.branches.map((br) => (
                    <tr
                      key={br.id}
                      onClick={() =>
                        onSelectHighlight({
                          connectors: [br.connector_code].filter(Boolean),
                          branchIds: [br.id],
                          materialTargetIds: [],
                          label: `Cabang ${br.id} → ${br.connector_code}`,
                        })
                      }
                      className="cursor-pointer hover:bg-blue-500/10"
                    >
                      <td className="px-2 py-1 font-mono-num text-slate-200 whitespace-nowrap">
                        {br.id} · {br.connector_code}
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="number"
                          value={br.length_mm}
                          onChange={(e) =>
                            updateBranchTopology(br.id, 'length_mm', Number(e.target.value))
                          }
                          className="w-16 rounded border border-white/10 bg-[#141820] px-1 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="number"
                          value={br.angle_deg}
                          onChange={(e) =>
                            updateBranchTopology(br.id, 'angle_deg', Number(e.target.value))
                          }
                          className="w-14 rounded border border-white/10 bg-[#141820] px-1 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                    </tr>
                  ))}
                  {doc.topology.branches.length === 0 && (
                    <tr>
                      <td colSpan={3} className="px-2 py-3 text-center text-slate-500">
                        Belum ada cabang topologi terdeteksi.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>

          {doc.summary.notes.length > 0 && (
            <p className="text-[11px] leading-relaxed text-slate-400">
              Catatan: {doc.summary.notes.join(' · ')}
            </p>
          )}
        </div>
      )}

      {/* Sub-tab 2: From-To Wire List (ALL rows, EN/JP verbatim raw_text, Copy per row) */}
      {subTab === 'wires' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              Menampilkan seluruh {filteredWires.length} baris kabel. Klik baris untuk menyorot di 3D.
            </span>
            <button
              type="button"
              onClick={addWireRow}
              className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-100 hover:bg-white/[0.12]"
            >
              <Plus className="h-3 w-3" />
              <span>Tambah Kabel</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116]">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="border-b border-white/10 bg-[#181C24] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">No</th>
                  <th className="px-2 py-1.5 font-medium">Color/Type/Size</th>
                  <th className="px-2 py-1.5 font-medium">Twist</th>
                  <th className="px-2 py-1.5 font-medium">From Con</th>
                  <th className="px-2 py-1.5 font-medium">From Term</th>
                  <th className="px-2 py-1.5 font-medium">To Con</th>
                  <th className="px-2 py-1.5 font-medium">To Term</th>
                  <th className="px-2 py-1.5 font-medium">Teks Asli EN/JP</th>
                  <th className="px-2 py-1.5 font-medium">Hal</th>
                  <th className="px-2 py-1.5 font-medium">Status</th>
                  <th className="px-1.5 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredWires.map((w) => {
                  const selected = Boolean(
                    highlightTarget?.label === `Wire #${w.no} (${w.from_con} → ${w.to_con})`,
                  );
                  return (
                    <tr
                      key={w.id}
                      onClick={() => highlightWire(w)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-blue-600/20' : 'hover:bg-blue-500/10'
                      }`}
                    >
                      <td className="px-1.5 py-0.5 font-mono-num" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.no}
                          onChange={(e) => updateWireField(w.id, 'no', e.target.value)}
                          className="w-10 rounded border border-transparent bg-transparent px-1 py-0.5 text-[11px] text-white focus:border-blue-500 focus:bg-[#141820] focus:outline-none"
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.color_type_size}
                          onChange={(e) => updateWireField(w.id, 'color_type_size', e.target.value)}
                          className={`${cellInputCls} ${
                            w.color_type_size === 'needs_review' ? 'text-amber-300' : ''
                          }`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.twist}
                          onChange={(e) => updateWireField(w.id, 'twist', e.target.value)}
                          className="w-12 rounded border border-transparent bg-transparent px-1 py-0.5 text-[11px] text-slate-200 focus:border-blue-500 focus:bg-[#141820] focus:outline-none"
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.from_con}
                          onChange={(e) => updateWireField(w.id, 'from_con', e.target.value)}
                          className={`${cellInputCls} font-mono-num`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.from_terminal}
                          onChange={(e) => updateWireField(w.id, 'from_terminal', e.target.value)}
                          className={`${cellInputCls} ${
                            w.from_terminal === 'needs_review' ? 'text-amber-300' : ''
                          }`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.to_con}
                          onChange={(e) => updateWireField(w.id, 'to_con', e.target.value)}
                          className={`${cellInputCls} font-mono-num`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={w.to_terminal}
                          onChange={(e) => updateWireField(w.id, 'to_terminal', e.target.value)}
                          className={`${cellInputCls} ${
                            w.to_terminal === 'needs_review' ? 'text-amber-300' : ''
                          }`}
                        />
                      </td>
                      <td className="max-w-[190px] px-2 py-0.5 text-slate-400" title={w.raw_text || ''}>
                        <span className="block truncate">{w.raw_text || '-'}</span>
                      </td>
                      <td className="px-2 py-0.5 font-mono-num text-slate-400">{w.source_page}</td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <select
                          value={w.confidence}
                          onChange={(e) =>
                            updateWireField(w.id, 'confidence', e.target.value as ConfidenceStatus)
                          }
                          className={`rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[10px] ${
                            w.confidence === 'needs_review'
                              ? 'text-amber-300'
                              : w.confidence === 'medium'
                                ? 'text-blue-300'
                                : 'text-emerald-300'
                          }`}
                        >
                          {CONFIDENCE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-0.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Salin baris"
                          onClick={() =>
                            void handleCopy(
                              [w.no, w.color_type_size, w.twist, w.from_con, w.from_terminal, w.to_con, w.to_terminal, w.raw_text || ''].join('\t'),
                              w.id,
                            )
                          }
                          className="mr-0.5 rounded p-0.5 text-slate-500 hover:bg-white/[0.08] hover:text-white"
                        >
                          {copiedId === w.id ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteWireRow(w.id)}
                          className="rounded p-0.5 text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredWires.length === 0 && (
                  <tr>
                    <td colSpan={11} className="px-2.5 py-4 text-center text-slate-500">
                      Tidak ada baris wire list yang terdeteksi atau cocok dengan filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-tab 3: Connector & Part No */}
      {subTab === 'connectors' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              Menampilkan seluruh {filteredConnectors.length} konektor. Perubahan langsung memperbarui ekspor &amp; label 3D.
            </span>
            <button
              type="button"
              onClick={addConnectorRow}
              className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-100 hover:bg-white/[0.12]"
            >
              <Plus className="h-3 w-3" />
              <span>Tambah Konektor</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116]">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="border-b border-white/10 bg-[#181C24] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Con Name</th>
                  <th className="px-2 py-1.5 font-medium">Manufacturer</th>
                  <th className="px-2 py-1.5 font-medium">Housing Part No</th>
                  <th className="px-2 py-1.5 font-medium">Terminal Part No</th>
                  <th className="px-2 py-1.5 font-medium">Wire Size</th>
                  <th className="px-2 py-1.5 font-medium">Seal</th>
                  <th className="px-2 py-1.5 font-medium">Qty</th>
                  <th className="px-2 py-1.5 font-medium">Teks Asli EN/JP</th>
                  <th className="px-2 py-1.5 font-medium">Status</th>
                  <th className="px-1.5 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredConnectors.map((c) => {
                  const selected = Boolean(highlightTarget?.connectors.includes(c.con_name));
                  return (
                    <tr
                      key={c.id}
                      onClick={() => highlightConnector(c)}
                      className={`cursor-pointer transition-colors ${
                        selected ? 'bg-amber-500/15' : 'hover:bg-blue-500/10'
                      }`}
                    >
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.con_name}
                          onChange={(e) => updateConnectorField(c.id, 'con_name', e.target.value)}
                          className={`${cellInputCls} font-mono-num font-semibold`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.manufacturer}
                          onChange={(e) => updateConnectorField(c.id, 'manufacturer', e.target.value)}
                          className={`${cellInputCls} ${c.manufacturer === 'needs_review' ? 'text-amber-300' : ''}`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.housing_part_no}
                          onChange={(e) => updateConnectorField(c.id, 'housing_part_no', e.target.value)}
                          className={`${cellInputCls} font-mono-num ${c.housing_part_no === 'needs_review' ? 'text-amber-300' : ''}`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.terminal_part_no}
                          onChange={(e) => updateConnectorField(c.id, 'terminal_part_no', e.target.value)}
                          className={`${cellInputCls} font-mono-num ${c.terminal_part_no === 'needs_review' ? 'text-amber-300' : ''}`}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.wire_size}
                          onChange={(e) => updateConnectorField(c.id, 'wire_size', e.target.value)}
                          className={cellInputCls}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          value={c.harness_seal}
                          onChange={(e) => updateConnectorField(c.id, 'harness_seal', e.target.value)}
                          className={cellInputCls}
                        />
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="number"
                          min={0}
                          value={c.qty}
                          onChange={(e) =>
                            updateConnectorField(c.id, 'qty', Math.max(0, Number(e.target.value)))
                          }
                          className="w-12 rounded border border-white/10 bg-[#141820] px-1 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
                        />
                      </td>
                      <td className="max-w-[180px] px-2 py-0.5 text-slate-400" title={c.raw_text || ''}>
                        <span className="block truncate">{c.raw_text || '-'}</span>
                      </td>
                      <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                        <select
                          value={c.confidence}
                          onChange={(e) =>
                            updateConnectorField(c.id, 'confidence', e.target.value as ConfidenceStatus)
                          }
                          className={`rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[10px] ${
                            c.confidence === 'needs_review'
                              ? 'text-amber-300'
                              : c.confidence === 'medium'
                                ? 'text-blue-300'
                                : 'text-emerald-300'
                          }`}
                        >
                          {CONFIDENCE_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value}>
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td className="px-1 py-0.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <button
                          type="button"
                          title="Salin baris"
                          onClick={() =>
                            void handleCopy(
                              [c.con_name, c.manufacturer, c.housing_part_no, c.terminal_part_no, c.wire_size, c.harness_seal, c.qty, c.raw_text || ''].join('\t'),
                              c.id,
                            )
                          }
                          className="mr-0.5 rounded p-0.5 text-slate-500 hover:bg-white/[0.08] hover:text-white"
                        >
                          {copiedId === c.id ? (
                            <Check className="h-3 w-3 text-emerald-400" />
                          ) : (
                            <Copy className="h-3 w-3" />
                          )}
                        </button>
                        <button
                          type="button"
                          onClick={() => deleteConnectorRow(c.id)}
                          className="rounded p-0.5 text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                        >
                          <Trash2 className="h-3 w-3" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
                {filteredConnectors.length === 0 && (
                  <tr>
                    <td colSpan={10} className="px-2.5 py-4 text-center text-slate-500">
                      Tidak ada konektor yang terdeteksi atau cocok dengan filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-tab 4: Taping, Tube & Accessories */}
      {subTab === 'materials' && (
        <div className="space-y-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] text-slate-400">
              Menampilkan seluruh {filteredMaterials.length} item material. Klik baris untuk menyorot cincin/sleeve di 3D.
            </span>
            <button
              type="button"
              onClick={addMaterialRow}
              className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-100 hover:bg-white/[0.12]"
            >
              <Plus className="h-3 w-3" />
              <span>Tambah Material</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116]">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="border-b border-white/10 bg-[#181C24] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Kategori</th>
                  <th className="px-2 py-1.5 font-medium">Nama Material</th>
                  <th className="px-2 py-1.5 font-medium">Part No</th>
                  <th className="px-2 py-1.5 font-medium">Warna</th>
                  <th className="px-2 py-1.5 font-medium">Angle/Pitch</th>
                  <th className="px-2 py-1.5 font-medium">Qty</th>
                  <th className="px-2 py-1.5 font-medium">Teks Asli EN/JP</th>
                  <th className="px-2 py-1.5 font-medium">Status</th>
                  <th className="px-1.5 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredMaterials.map((m) => (
                  <tr
                    key={m.id}
                    onClick={() => highlightMaterial(m)}
                    className="cursor-pointer transition-colors hover:bg-blue-500/10"
                  >
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={m.category}
                        onChange={(e) =>
                          updateMaterialField(m.id, 'category', e.target.value as MaterialCategory)
                        }
                        className="rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
                      >
                        {MATERIAL_CATEGORIES.map((cat) => (
                          <option key={cat.value} value={cat.value}>
                            {cat.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        value={m.name}
                        onChange={(e) => updateMaterialField(m.id, 'name', e.target.value)}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        value={m.part_no}
                        onChange={(e) => updateMaterialField(m.id, 'part_no', e.target.value)}
                        className={`${cellInputCls} font-mono-num ${m.part_no === 'needs_review' ? 'text-amber-300' : ''}`}
                      />
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        value={m.color}
                        onChange={(e) => updateMaterialField(m.id, 'color', e.target.value)}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        value={m.angle}
                        onChange={(e) => updateMaterialField(m.id, 'angle', e.target.value)}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <input
                        type="number"
                        min={0}
                        value={m.count}
                        onChange={(e) =>
                          updateMaterialField(m.id, 'count', Math.max(0, Number(e.target.value)))
                        }
                        className="w-12 rounded border border-white/10 bg-[#141820] px-1 py-0.5 font-mono-num text-[11px] text-white focus:border-blue-500 focus:outline-none"
                      />
                    </td>
                    <td className="max-w-[180px] px-2 py-0.5 text-slate-400" title={m.raw_text || ''}>
                      <span className="block truncate">{m.raw_text || '-'}</span>
                    </td>
                    <td className="px-1 py-0.5" onClick={(e) => e.stopPropagation()}>
                      <select
                        value={m.confidence}
                        onChange={(e) =>
                          updateMaterialField(m.id, 'confidence', e.target.value as ConfidenceStatus)
                        }
                        className={`rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[10px] ${
                          m.confidence === 'needs_review'
                            ? 'text-amber-300'
                            : m.confidence === 'medium'
                              ? 'text-blue-300'
                              : 'text-emerald-300'
                        }`}
                      >
                        {CONFIDENCE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-0.5 whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        title="Salin baris"
                        onClick={() =>
                          void handleCopy(
                            [m.category, m.name, m.part_no, m.color, m.angle, m.count, m.raw_text || ''].join('\t'),
                            m.id,
                          )
                        }
                        className="mr-0.5 rounded p-0.5 text-slate-500 hover:bg-white/[0.08] hover:text-white"
                      >
                        {copiedId === m.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteMaterialRow(m.id)}
                        className="rounded p-0.5 text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredMaterials.length === 0 && (
                  <tr>
                    <td colSpan={9} className="px-2.5 py-4 text-center text-slate-500">
                      Tidak ada material taping/tube yang terdeteksi atau cocok dengan filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Sub-tab 5: Kode & Catatan AI (AI Code & Spec Extractor — EN + JA/Kanji/Katakana) */}
      {subTab === 'other_codes' && (
        <div className="space-y-1.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] text-slate-400">
              Menampilkan seluruh {filteredOtherCodes.length} kode supplier, tube/COT-FR, legenda warna/AVSS, stamp/tanggal, remark &amp; label JP/Kanji.
            </span>
            <button
              type="button"
              onClick={addOtherCodeRow}
              className="flex items-center gap-1 rounded border border-white/12 bg-white/[0.06] px-2 py-0.5 text-[11px] text-slate-100 hover:bg-white/[0.12]"
            >
              <Plus className="h-3 w-3" />
              <span>Tambah Kode</span>
            </button>
          </div>
          <div className="overflow-x-auto rounded-lg border border-white/10 bg-[#0E1116]">
            <table className="w-full border-collapse text-left text-[11px]">
              <thead className="border-b border-white/10 bg-[#181C24] text-slate-400">
                <tr>
                  <th className="px-2 py-1.5 font-medium">Kode</th>
                  <th className="px-2 py-1.5 font-medium">Kategori</th>
                  <th className="px-2 py-1.5 font-medium">Label</th>
                  <th className="px-2 py-1.5 font-medium">Teks Asli (EN / JP / Kanji)</th>
                  <th className="px-2 py-1.5 font-medium">Terjemahan EN</th>
                  <th className="px-2 py-1.5 font-medium">Hal</th>
                  <th className="px-2 py-1.5 font-medium">Status</th>
                  <th className="px-1.5 py-1.5" />
                </tr>
              </thead>
              <tbody className="divide-y divide-white/[0.06]">
                {filteredOtherCodes.map((o) => (
                  <tr key={o.id} className="transition-colors hover:bg-blue-500/10">
                    <td className="px-1 py-0.5">
                      <input
                        value={o.code}
                        onChange={(e) => updateOtherCodeField(o.id, 'code', e.target.value)}
                        className={`${cellInputCls} font-mono-num font-semibold text-blue-200`}
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <select
                        value={o.category}
                        onChange={(e) =>
                          updateOtherCodeField(
                            o.id,
                            'category',
                            e.target.value as OtherCodeCategory,
                          )
                        }
                        className="rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[11px] text-slate-200 focus:border-blue-500 focus:outline-none"
                      >
                        {OTHER_CODE_CATEGORIES.map((cat) => (
                          <option key={cat.value} value={cat.value}>
                            {cat.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        value={o.label}
                        onChange={(e) => updateOtherCodeField(o.id, 'label', e.target.value)}
                        className={cellInputCls}
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        value={o.raw_text}
                        onChange={(e) => updateOtherCodeField(o.id, 'raw_text', e.target.value)}
                        className="w-full min-w-[180px] rounded border border-transparent bg-transparent px-1.5 py-0.5 text-[11px] text-slate-100 focus:border-blue-500/60 focus:bg-[#0E1116] focus:outline-none"
                      />
                    </td>
                    <td className="px-1 py-0.5">
                      <input
                        value={o.translation_en}
                        onChange={(e) =>
                          updateOtherCodeField(o.id, 'translation_en', e.target.value)
                        }
                        className={`${cellInputCls} text-slate-300`}
                      />
                    </td>
                    <td className="px-2 py-0.5 font-mono-num text-slate-400">{o.source_page}</td>
                    <td className="px-1 py-0.5">
                      <select
                        value={o.confidence}
                        onChange={(e) =>
                          updateOtherCodeField(
                            o.id,
                            'confidence',
                            e.target.value as ConfidenceStatus,
                          )
                        }
                        className={`rounded border border-white/10 bg-[#141820] px-1 py-0.5 text-[10px] ${
                          o.confidence === 'needs_review'
                            ? 'text-amber-300'
                            : o.confidence === 'medium'
                              ? 'text-blue-300'
                              : 'text-emerald-300'
                        }`}
                      >
                        {CONFIDENCE_OPTIONS.map((opt) => (
                          <option key={opt.value} value={opt.value}>
                            {opt.label}
                          </option>
                        ))}
                      </select>
                    </td>
                    <td className="px-1 py-0.5 whitespace-nowrap">
                      <button
                        type="button"
                        title="Salin baris"
                        onClick={() =>
                          void handleCopy(
                            [o.code, o.category, o.label, o.raw_text, o.translation_en].join('\t'),
                            o.id,
                          )
                        }
                        className="mr-0.5 rounded p-0.5 text-slate-500 hover:bg-white/[0.08] hover:text-white"
                      >
                        {copiedId === o.id ? (
                          <Check className="h-3 w-3 text-emerald-400" />
                        ) : (
                          <Copy className="h-3 w-3" />
                        )}
                      </button>
                      <button
                        type="button"
                        onClick={() => deleteOtherCodeRow(o.id)}
                        className="rounded p-0.5 text-slate-500 hover:bg-red-500/15 hover:text-red-300"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    </td>
                  </tr>
                ))}
                {filteredOtherCodes.length === 0 && (
                  <tr>
                    <td colSpan={8} className="px-2.5 py-4 text-center text-slate-500">
                      Tidak ada kode tambahan atau catatan AI yang cocok dengan filter.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
