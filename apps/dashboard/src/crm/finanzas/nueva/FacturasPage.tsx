/** «Facturas» · Finanzas desde cero. De compra: one row per SII document (`/compras`), with its files. De venta: not served by the API yet. */
import { useMemo, useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { Badge, ConfirmDialog, fmtDate, ResourceGate, SearchInput, Segmented, Skeleton, toast } from "../../ui";
import { useResource } from "../../useResource";
import { fetchCompras } from "./facturasApi";
import { ChipBar } from "./ChipBar";
import { DocCell } from "./DocCell";
import { DocViewer } from "./DocViewer";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { classText, filterCompras, supplierText, typeText, type Compra, type ComprasData, type FacturaChip } from "./facturasCalc";
import { FacturasVenta } from "./FacturasVenta";
import { FinTable, type Col } from "./FinTable";
import { clientName } from "./gastosCalc";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { clp } from "./plataCalc";
import type { FinDocument } from "./plataApi";
import { SiiUpload } from "./SiiUpload";
import { fetchInvoices } from "../../pagos/invoiceApi";
import { PorFacturar, casesToInvoice } from "../../pagos/PorFacturar";
import { fetchPipeline } from "../../crmApi";
import { RegistroPanel } from "./RegistroPanel";
import { useWrites } from "./useWrites";

type Navigate = (section: CrmSection, id?: string | null) => void;
const nd = (n: number | null) => (n === null ? <span className="text-ink-faint">sin dato</span> : clp(n));

function Body({ data, patch, reload, navigate }: { navigate: Navigate; data: ComprasData; patch: (c: (d: ComprasData) => ComprasData) => void; reload: () => void }) {
  const { run, pending } = useWrites<ComprasData>(data, patch, reload);
  const [chip, setChip] = useState<FacturaChip>("todas");
  const [q, setQ] = useState("");
  const [wide, setWide] = useState(false);
  const [viewer, setViewer] = useState<{ rowId: string; docId: string } | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ r: Compra; d: FinDocument } | null>(null);
  const rows = data.rows;
  const shown = useMemo(() => filterCompras(rows, chip, q), [rows, chip, q]);
  const count = (c: FacturaChip) => filterCompras(rows, c, "").length;
  const filtered = chip !== "todas" || q.trim() !== "";
  const sum = (f: (r: Compra) => number | null) => shown.reduce((a, r) => a + (f(r) ?? 0), 0);
  const sinArchivo = rows.filter((r) => r.documents.length === 0).length;
  const viewerRow = viewer ? rows.find((r) => r.id === viewer.rowId) ?? null : null;
  const mapRow = (id: string, f: (r: Compra) => Compra) => (d: ComprasData): ComprasData => ({ ...d, rows: d.rows.map((r) => (r.id === id ? f(r) : r)) });
  const attach = (r: Compra, file: File) => {
    const problem = docProblem(file);
    if (problem) { toast(problem, "bad"); return; }
    const temp: FinDocument = { id: `tmp-${Date.now()}`, kind: "factura", filename: file.name, content_type: file.type, byte_size: file.size, attached_at: new Date().toISOString(), attached_by: "" };
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: [...x.documents, temp] })), () => attachDocument("purchase_document", r.id, file, "factura"), "Archivo adjuntado.");
  };
  const dropDoc = (r: Compra, d: FinDocument, reason: string) => {
    setRemovingDoc(null);
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: x.documents.filter((y) => y.id !== d.id) })), () => removeDocument(d.id, reason), "Archivo quitado.");
  };
  const cols: Col<Compra>[] = [
    { key: "folio", label: "Folio", width: "6rem", cell: (r) => <span className="tabular-nums">{r.folio}</span>, total: `Total (${shown.length})` },
    { key: "fecha", label: "Fecha", width: "7rem", cell: (r) => (r.date ? fmtDate(r.date) : "—") },
    { key: "tipo", label: "Documento", cell: (r) => (r.doc_type === 61 ? <span><Badge tone="warn">{typeText(r.doc_type)}</Badge>{r.classification === "personal" ? <span className="ml-1 text-ink-faint">· {classText(r.classification)}</span> : null}</span> : <span>{typeText(r.doc_type)} <span className="text-ink-faint">· {classText(r.classification)}</span></span>) },
    { key: "prov", label: "Proveedor", cell: (r) => <span className="inline-block max-w-[16rem] truncate align-middle" title={r.supplier ?? ""}>{supplierText(r)}</span> },
    { key: "para", label: "Para", cell: (r) => (r.case ? <span className="inline-block max-w-[14rem] truncate align-middle" title={r.case.title}>{clientName(r.case)}</span> : <span className="text-ink-faint">—</span>) },
    ...(wide ? [
      { key: "neto", label: "Neto", align: "right" as const, cell: (r: Compra) => nd(r.neto), total: clp(filtered ? sum((r) => r.neto) : data.totals.neto) },
      { key: "iva", label: "IVA", align: "right" as const, cell: (r: Compra) => nd(r.iva), total: clp(filtered ? sum((r) => r.iva) : data.totals.iva) },
    ] : []),
    { key: "total", label: "Total con IVA", align: "right", cell: (r) => clp(r.total), total: clp(filtered ? sum((r) => r.total) : data.totals.total) },
    { key: "doc", label: "Comprobante", cell: (r) => <DocCell docs={r.documents} onOpen={(d) => setViewer({ rowId: r.id, docId: d.id })} onAttach={(f) => attach(r, f)} disabled={pending.has(r.id)} /> },
  ];
  return (
    <>
      <div className="mt-3 flex flex-wrap items-center gap-3">
        <button type="button" aria-pressed={chip === "sinarchivo"} onClick={() => setChip(chip === "sinarchivo" ? "todas" : "sinarchivo")} className={`min-h-8 rounded-full border px-2.5 text-[12px] font-semibold ${sinArchivo ? "border-warn/40 bg-warn-bg text-warn" : "border-line text-ink-muted"} ${chip === "sinarchivo" ? "ring-2 ring-brand-600" : ""}`}>{sinArchivo} sin comprobante</button>
        <label className="flex items-center gap-1.5 text-[12px] text-ink-muted"><input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} /> Ver neto e IVA</label>
        <span className="flex-1" />
        <SearchInput value={q} onChange={setQ} label="Buscar una factura" placeholder="Buscar…" className="!h-9 sm:!w-64" />
      </div>
      <div className="mt-3"><ChipBar label="Filtrar facturas" value={chip} onChange={setChip} options={[{ id: "todas", label: "Todas", count: count("todas") }, { id: "mercaderia", label: "Mercadería", count: count("mercaderia") }, { id: "flete", label: "Fletes", count: count("flete") }, { id: "gasto", label: "Gastos", count: count("gasto") }, { id: "nc", label: "Notas de crédito", count: count("nc") }]} /></div>
      <p className="mt-2 text-[12px] text-ink-muted">Facturas que los proveedores nos emitieron, del SII. Las notas de crédito restan. Haz clic en una para ver quién la pagó, cuándo y sus papeles.</p>
      <div className="mt-3"><FinTable label="Facturas de compra" cols={cols} rows={shown} rowKey={(r) => r.id} onOpen={(r) => { if (r.classification !== "personal") navigate("fin-gastos", r.id); }} rowClass={(r) => (r.classification === "personal" ? "!cursor-default" : "")} maxHeight="calc(100vh - 22rem)" empty="No hay facturas con ese filtro." /></div>
      {viewerRow ? <DocViewer title={`${typeText(viewerRow.doc_type)} ${viewerRow.folio}`} docs={viewerRow.documents} docId={viewer!.docId} busy={pending.has(viewerRow.id)} onSelect={(docId) => setViewer({ rowId: viewerRow.id, docId })} onClose={() => setViewer(null)}
        onAttach={(f) => attach(viewerRow, f)} onRemove={(d) => setRemovingDoc({ r: viewerRow, d })} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.r, removingDoc.d, r)} /> : null}
    </>
  );
}

/** «Por facturar»: won cases with a client OC and no factura yet (owner request 2026-10-28). Same two reads the old Pagos page used. */
function PorFacturarStrip({ navigate }: { navigate: Navigate }) {
  const [inv] = useResource(fetchInvoices);
  const [pipe] = useResource(fetchPipeline);
  if (inv.kind !== "ready" || pipe.kind !== "ready") return null;
  return <div className="mt-4"><PorFacturar cases={casesToInvoice(pipe.data.items, inv.data.items)} navigate={navigate} /></div>;
}

export function FacturasPage({ navigate, id }: { navigate: Navigate; id?: string | null }) {
  const [state, reload, , patch] = useResource(fetchCompras);
  const [side, setSide] = useState<"compra" | "venta">("venta");
  const [all, setAll] = useState(false);
  const [bump, setBump] = useState(0);
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="facturas" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} /> : null}
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Facturas</h2>
        <Segmented<"compra" | "venta"> label="Tipo de factura" value={side} onChange={setSide} options={[{ value: "venta", label: "De venta" }, { value: "compra", label: "De compra" }]} />
        <span className="flex-1" />
        <SiiUpload side={side} onDone={() => { reload(); setBump((n) => n + 1); }} />
      </div>
      {side === "venta" ? <PorFacturarStrip key={`pf${bump}`} navigate={navigate} /> : null}
      {side === "venta" ? <FacturasVenta key={bump} id={id} navigate={navigate} /> : (
        <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={8} /></div>} errorTitle="No se pudieron cargar las facturas">
          {(d) => <Body data={d} patch={patch} reload={reload} navigate={navigate} />}
        </ResourceGate>
      )}
    </div>
  );
}
