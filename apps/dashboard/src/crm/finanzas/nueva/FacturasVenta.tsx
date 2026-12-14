/** Facturas › De venta: invoices we issued (`GET finance/facturas-venta`), with what was collected and the files (subject_kind invoice). */
import { useState } from "react";
import { Badge, ConfirmDialog, fmtDate, ResourceGate, Skeleton, toast } from "../../ui";
import { useResource } from "../../useResource";
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import { DocCell } from "./DocCell";
import { DocViewer } from "./DocViewer";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { FinTable, type Col } from "./FinTable";
import { clientName } from "./gastosCalc";
import { restoreDocument } from "./gastosApi";
import { clp } from "./plataCalc";
import type { FinDocument } from "./plataApi";
import { useWrites } from "./useWrites";
import { InvoiceDrawer } from "./InvoiceDrawer";
import { correctPayment } from "./invoiceCorrect";
import { markInvoicePaid, markInvoiceUnpaid } from "../../pagos/invoiceApi";
import { plainError } from "./plainError";

export interface VentaInvoice {
  id: string; doc_type: number; folio: number; date: string | null; client: string;
  case: { id: string; title: string; org_name: string | null } | null;
  version: number;
  neto: number | null; exento: number | null; iva: number | null; total: number; cobrado: number; por_cobrar: number;
  pagada_sin_comprobante?: boolean; anulada_por?: { id: string; folio: number } | null; anula?: { id: string; folio: number } | null; alertas?: string[];
  payments: Array<{ id: string; paid_on: string; amount_clp: number }>;
  documents: FinDocument[];
  attach_to: { subject_kind: "invoice"; subject_id: string };
}
export interface VentaInvoices { period: string | null; rows: VentaInvoice[]; totals: Record<string, number> }
export const fetchVentaInvoices = () => fetchJsonGet<VentaInvoices>(operatorApiUrl("/v2/workspace/finance/facturas-venta"));

/** «por cobrar» / «pagada el …» / «devuelve plata» for a sales invoice, from its own total and collected amount. */
export function invoiceState(r: Pick<VentaInvoice, "total" | "cobrado" | "payments" | "doc_type"> & Partial<Pick<VentaInvoice, "pagada_sin_comprobante" | "anulada_por" | "anula">>): { text: string; tone: "good" | "warn" | "none" } {
  if (r.anula) return { text: `anula la factura ${r.anula.folio}`, tone: "none" };
  if (r.doc_type === 61) return { text: "devuelve plata", tone: "none" };
  if (r.anulada_por) return { text: `anulada por nota de crédito ${r.anulada_por.folio}`, tone: "none" };
  if (r.pagada_sin_comprobante) return { text: "dice pagada, falta el comprobante", tone: "warn" };
  if (r.cobrado >= r.total) return { text: `pagada${r.payments.length ? ` el ${fmtDate(r.payments[r.payments.length - 1].paid_on)}` : ""}`, tone: "good" };
  return { text: r.cobrado > 0 ? `cobrado ${clp(r.cobrado)}` : "por cobrar", tone: "warn" };
}

function Body({ data, patch, reload }: { data: VentaInvoices; patch: (c: (d: VentaInvoices) => VentaInvoices) => void; reload: () => void }) {
  const { run, pending } = useWrites<VentaInvoices>(data, patch, reload);
  const [viewer, setViewer] = useState<{ rowId: string; docId: string } | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ r: VentaInvoice; d: FinDocument } | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const [fixing, setFixing] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const todayISO = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const openRow = openId ? data.rows.find((r) => r.id === openId) ?? null : null;
  const correct = async (r: VentaInvoice, paymentId: string, paidOn: string, amount: number) => {
    const before = data;
    const old = r.payments.find((p) => p.id === paymentId)!;
    setFixing(true); setFixError(null);
    // The invoice reads unpaid at once; it stays that way if the second step fails.
    patch(mapRow(r.id, (x) => ({ ...x, payments: x.payments.filter((p) => p.id !== paymentId), cobrado: x.cobrado - old.amount_clp, por_cobrar: x.por_cobrar + old.amount_clp, version: x.version + 1 })));
    const out = await correctPayment({
      unpay: () => markInvoiceUnpaid({ invoice_id: r.id, invoice_version: r.version, payment_id: paymentId }),
      versionNow: async () => (await fetchVentaInvoices()).rows.find((x) => x.id === r.id)!.version,
      pay: (version) => markInvoicePaid({ invoice_id: r.id, invoice_version: version, paid_on: paidOn, amount }),
    });
    setFixing(false);
    if (out.ok) { toast("Pago corregido.", "good"); reload(); return; }
    if (out.step === 1) { patch(() => before); setFixError(plainError(out.error)); return; }
    setFixError("Se quitó el pago viejo, pero no se pudo registrar el correcto. La factura quedó sin ese pago (por cobrar): vuelve a corregirla o registra el pago de nuevo.");
    reload();
  };
  const viewerRow = viewer ? data.rows.find((r) => r.id === viewer.rowId) ?? null : null;
  const mapRow = (id: string, f: (r: VentaInvoice) => VentaInvoice) => (d: VentaInvoices): VentaInvoices => ({ ...d, rows: d.rows.map((r) => (r.id === id ? f(r) : r)) });
  const attach = (r: VentaInvoice, file: File) => {
    const problem = docProblem(file);
    if (problem) { toast(problem, "bad"); return; }
    const temp: FinDocument = { id: `tmp-${Date.now()}`, kind: "factura", filename: file.name, content_type: file.type, byte_size: file.size, attached_at: new Date().toISOString(), attached_by: "" };
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: [...x.documents, temp] })), () => attachDocument("invoice", r.attach_to.subject_id, file, "factura"), "Archivo adjuntado.");
  };
  const dropDoc = (r: VentaInvoice, d: FinDocument, reason: string) => {
    setRemovingDoc(null);
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: x.documents.filter((y) => y.id !== d.id) })), () => removeDocument(d.id, reason), "Archivo quitado.", { undo: { label: "Deshacer", run: () => void run(r.id, (x) => x, () => restoreDocument(d.id), "Archivo devuelto.") } });
  };
  const sinArchivo = data.rows.filter((r) => r.documents.length === 0).length;
  const cols: Col<VentaInvoice>[] = [
    { key: "folio", label: "Folio", width: "6rem", cell: (r) => (r.doc_type === 61 ? <span><Badge tone="warn">nota de crédito</Badge> {r.folio}</span> : <span className="tabular-nums">{r.folio}</span>), total: `Total (${data.rows.length})` },
    { key: "fecha", label: "Fecha", width: "7rem", cell: (r) => (r.date ? fmtDate(r.date) : "—") },
    { key: "cliente", label: "Cliente", cell: (r) => <span className="inline-block max-w-[8rem] truncate align-middle" title={r.client}>{r.case ? clientName(r.case) : r.client}</span> },
    { key: "total", label: "Total con IVA", align: "right", cell: (r) => clp(r.total), total: clp(data.totals.total ?? 0) },
    { key: "estado", label: "Estado", cell: (r) => { const s = invoiceState(r); return <span className="inline-flex flex-col gap-0.5">{s.tone === "none" ? <Badge tone="warn">{s.text}</Badge> : <Badge tone={s.tone}>{s.text}</Badge>}{r.alertas?.includes("pago_antes_de_emitir") ? <Badge tone="bad">pago antes de emitir la factura</Badge> : null}</span>; } },
    { key: "doc", label: "Comprobante", cell: (r) => <DocCell docs={r.documents} onOpen={(d) => setViewer({ rowId: r.id, docId: d.id })} onAttach={(f) => attach(r, f)} disabled={pending.has(r.id)} /> },
  ];
  return (
    <>
      <p className="mt-3 text-[12px] text-ink-muted">{sinArchivo} sin comprobante · Cobrado <b className="tabular-nums text-ink">{clp(data.totals.cobrado ?? 0)}</b> · Por cobrar <b className="tabular-nums text-ink">{clp(data.totals.por_cobrar ?? 0)}</b> · «Cobrado» solo cuenta pagos registrados (y anticipos anotados), no el estado «pagada» del SII; por eso puede diferir de Ventas. Las notas de crédito restan y anulan su factura.</p>
      <div className="mt-3"><FinTable label="Facturas de venta" cols={cols} rows={data.rows} rowKey={(r) => r.id} onOpen={(r) => { setFixError(null); setOpenId(r.id); }} maxHeight="calc(100vh - 22rem)" empty="Todavía no hay facturas de venta." /></div>
      {openRow ? <InvoiceDrawer r={openRow} today={todayISO} busy={fixing} error={fixError} onClose={() => setOpenId(null)} onCorrect={(pid, day, amt) => void correct(openRow, pid, day, amt)} /> : null}
      {viewerRow ? <DocViewer title={`Factura ${viewerRow.folio}`} docs={viewerRow.documents} docId={viewer!.docId} busy={pending.has(viewerRow.id)} onSelect={(docId) => setViewer({ rowId: viewerRow.id, docId })} onClose={() => setViewer(null)}
        onAttach={(f) => attach(viewerRow, f)} onRemove={(d) => setRemovingDoc({ r: viewerRow, d })} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.r, removingDoc.d, r)} /> : null}
    </>
  );
}

export function FacturasVenta() {
  const [state, reload, , patch] = useResource(fetchVentaInvoices);
  return <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} /></div>} errorTitle="No se pudieron cargar las facturas de venta">{(d) => <Body data={d} patch={patch} reload={reload} />}</ResourceGate>;
}
