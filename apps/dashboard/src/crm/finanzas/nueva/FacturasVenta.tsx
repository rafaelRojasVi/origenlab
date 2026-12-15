/** Facturas › De venta: invoices we issued (`GET finance/facturas-venta`), with what was collected and the files (subject_kind invoice). */
import { useRef, useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { Badge, ConfirmDialog, fmtDate, ResourceGate, Skeleton, toast } from "../../ui";
import { useResource } from "../../useResource";
import { fetchJsonGet, operatorApiUrl } from "../../../api/operatorClient";
import { DocCell } from "./DocCell";
import { DocViewer } from "./DocViewer";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { CederSheet, PayoutSheet } from "./FactoringSheets";
import { RegistroPanel } from "./RegistroPanel";
import { FinTable, type Col } from "./FinTable";
import { clientName } from "./gastosCalc";
import { convertPaymentToPayout, cedeInvoice, recordCessionPayout, recordCessionRelease, removeCessionPayout, restoreDocument, undoInvoiceCession } from "./gastosApi";
import { clp } from "./plataCalc";
import type { FinDocument } from "./plataApi";
import { useWrites } from "./useWrites";
import { CESION_STATE, type Cesion } from "./factoringCalc";
import { InvoiceDrawer } from "./InvoiceDrawer";
import { cedidoLine } from "./cedidoCalc";
import { correctPayment } from "./invoiceCorrect";
import { markInvoicePaid, markInvoiceUnpaid } from "../../pagos/invoiceApi";
import { plainError } from "./plainError";

export interface VentaInvoice {
  id: string; doc_type: number; folio: number; date: string | null; client: string;
  case: { id: string; title: string; org_name: string | null } | null;
  version: number;
  neto: number | null; exento: number | null; iva: number | null; total: number; cobrado: number; por_cobrar: number;
  pagada_sin_comprobante?: boolean; anulada_por?: { id: string; folio: number } | null; anula?: { id: string; folio: number } | null; alertas?: string[];
  payments: Array<{ id: string; paid_on: string; amount_clp: number; posible_liquidacion?: boolean }>;
  cedido_sin_liquidar?: number;
  cesion?: Cesion | null;
  documents: FinDocument[];
  attach_to: { subject_kind: "invoice"; subject_id: string };
}
export interface VentaInvoices { period: string | null; rows: VentaInvoice[]; totals: Record<string, number> & { cedido_sin_liquidar?: { count: number; total: number } } }
export const fetchVentaInvoices = () => fetchJsonGet<VentaInvoices>(operatorApiUrl("/v2/workspace/finance/facturas-venta"));

/** «por cobrar» / «pagada el …» / «devuelve plata» for a sales invoice, from its own total and collected amount. */
export function invoiceState(r: Pick<VentaInvoice, "total" | "cobrado" | "payments" | "doc_type"> & Partial<Pick<VentaInvoice, "pagada_sin_comprobante" | "anulada_por" | "anula" | "cesion">>): { text: string; tone: "good" | "warn" | "none" } {
  if (r.cesion) return { text: CESION_STATE[r.cesion.estado].replace(/^cedida/, "cedida a factoring"), tone: r.cesion.estado === "liquidada" ? "good" : "warn" };
  if (r.anula) return { text: `anula la factura ${r.anula.folio}`, tone: "none" };
  if (r.doc_type === 61) return { text: "devuelve plata", tone: "none" };
  if (r.anulada_por) return { text: `anulada por nota de crédito ${r.anulada_por.folio}`, tone: "none" };
  if (r.pagada_sin_comprobante) return { text: "dice pagada, falta el comprobante", tone: "warn" };
  if (r.cobrado >= r.total) return { text: `pagada${r.payments.length ? ` el ${fmtDate(r.payments[r.payments.length - 1].paid_on)}` : ""}`, tone: "good" };
  return { text: r.cobrado > 0 ? `cobrado ${clp(r.cobrado)}` : "por cobrar", tone: "warn" };
}

function Body({ routeId, data, patch, reload, navigate }: { routeId: string | null; navigate: (s: CrmSection, id?: string | null) => void; data: VentaInvoices; patch: (c: (d: VentaInvoices) => VentaInvoices) => void; reload: () => void }) {
  const { run, pending } = useWrites<VentaInvoices>(data, patch, reload);
  const [viewer, setViewer] = useState<{ rowId: string; docId: string } | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ r: VentaInvoice; d: FinDocument } | null>(null);
  // The open invoice lives in the address (#/finanzas/facturas/<id>): Back closes it, reload keeps it, it can be linked.
  const openId = routeId;
  const setOpenId = (id: string | null) => navigate("fin-facturas", id);
  const [fixing, setFixing] = useState(false);
  const [fixError, setFixError] = useState<string | null>(null);
  const todayISO = (() => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; })();
  const [sheet, setSheet] = useState<null | "ceder" | "payout" | "release">(null);
  const [sheetBusy, setSheetBusy] = useState(false);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [confirm, setConfirm] = useState<null | { kind: "undo" } | { kind: "payout"; id: string } | { kind: "pay"; id: string } | { kind: "convert"; id: string }>(null);
  const [history, setHistory] = useState(false);
  // A retry after a failed settlement reuses the file already uploaded: it must not be attached twice.
  const uploaded = useRef<{ file: File; id: string } | null>(null);
  const [cessionViewer, setCessionViewer] = useState<string | null>(null);
  const cedido = cedidoLine(data.rows, data.totals.cedido_sin_liquidar);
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
  /** A factoring command: send, then reload the page's truth (the discount and the balances move). */
  const act = async (r: VentaInvoice, command: () => Promise<unknown>, done: string): Promise<string | null> => {
    setSheetBusy(true); setSheetError(null);
    const err = await run(r.id, (d) => d, command, done, { inline: true });
    setSheetBusy(false);
    if (!err) reload();
    return err;
  };
  const sheetAct = async (r: VentaInvoice, command: () => Promise<unknown>, done: string) => { const err = await act(r, command, done); if (err) setSheetError(err); else { uploaded.current = null; setSheet(null); } };
  const collect = async (r: VentaInvoice, paidOn: string, amount: number) => {
    const err = await act(r, () => markInvoicePaid({ invoice_id: r.id, invoice_version: r.version, paid_on: paidOn, amount }), "Cobro registrado.");
    if (err) setFixError(err);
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
    { key: "estado", label: "Estado", cell: (r) => { const s = invoiceState(r); return <span className="inline-flex flex-col gap-0.5">{s.tone === "none" ? <Badge tone="warn">{s.text}</Badge> : <Badge tone={s.tone}>{s.text}</Badge>}{r.alertas?.includes("pagos_de_cliente_no_cuentan") ? <Badge tone="bad">pagos del cliente no cuentan</Badge> : null}{r.alertas?.includes("pago_antes_de_emitir") ? <Badge tone="bad">pago antes de emitir la factura</Badge> : null}</span>; } },
    { key: "doc", label: "Comprobante", cell: (r) => <DocCell docs={r.documents} onOpen={(d) => setViewer({ rowId: r.id, docId: d.id })} onAttach={(f) => attach(r, f)} disabled={pending.has(r.id)} /> },
  ];
  return (
    <>
      <p className="mt-3 text-[12px] text-ink-muted">{sinArchivo} sin comprobante · Cobrado <b className="tabular-nums text-ink">{clp(data.totals.cobrado ?? 0)}</b> · Por cobrar <b className="tabular-nums text-ink">{clp(data.totals.por_cobrar ?? 0)}</b>{cedido.n > 0 ? <> · Cedido a factoring, falta la liquidación: <b className="tabular-nums text-ink">{cedido.n} · {clp(cedido.total)}</b></> : null} · «Cobrado» solo cuenta pagos registrados (y anticipos anotados), no el estado «pagada» del SII; por eso puede diferir de Ventas. Las notas de crédito restan y anulan su factura.</p>
      <div className="mt-3"><FinTable label="Facturas de venta" cols={cols} rows={data.rows} rowKey={(r) => r.id} onOpen={(r) => { setFixError(null); setOpenId(r.id); }} maxHeight="calc(100vh - 22rem)" empty="Todavía no hay facturas de venta." /></div>
      {openRow ? <InvoiceDrawer r={openRow} busy={fixing || sheetBusy} error={fixError} actions={{
        onClose: () => setOpenId(null), onCorrect: (pid, day, amt) => void correct(openRow, pid, day, amt), onCollect: (d, m) => void collect(openRow, d, m),
        onRemovePayment: (id) => setConfirm({ kind: "pay", id }), onOpenDoc: (d) => setViewer({ rowId: openRow.id, docId: d.id }), onAttach: (f) => attach(openRow, f),
        onSale: (id) => navigate("fin-casos", id), onHistory: () => setHistory(true),
        onCede: () => { setSheetError(null); setSheet("ceder"); }, onPayout: (m) => { setSheetError(null); setSheet(m); }, onConvertPayment: (id) => setConfirm({ kind: "convert", id }), onUndoCession: () => setConfirm({ kind: "undo" }),
        onRemovePayout: (id) => setConfirm({ kind: "payout", id }), onOpenCessionDoc: (d) => setCessionViewer(d.id),
        onAttachCession: (f) => { const c = openRow.cesion; const bad = docProblem(f); if (c && bad) toast(bad, "bad"); else if (c) void act(openRow, () => attachDocument("invoice_cession", c.id, f, "comprobante"), "Archivo adjuntado a la cesión."); },
      }} /> : null}
      {openRow && sheet === "ceder" ? <CederSheet total={openRow.total} today={todayISO} busy={sheetBusy} error={sheetError} onClose={() => setSheet(null)} onSave={(a) => void sheetAct(openRow, () => cedeInvoice({ invoice_id: openRow.id, expected_version: openRow.version, ...a }), "Factura cedida.")} /> : null}
      {openRow?.cesion && (sheet === "payout" || sheet === "release") ? <PayoutSheet mode={sheet} cesion={openRow.cesion} today={todayISO} busy={sheetBusy} error={sheetError} onClose={() => setSheet(null)} onSave={(a) => {
        const c = openRow.cesion!;
        void sheetAct(openRow, async () => {
          // The settlement file goes on the cession first; the payout then points at it.
          if (a.file && uploaded.current?.file !== a.file) uploaded.current = { file: a.file, id: (await attachDocument("invoice_cession", c.id, a.file, "comprobante")).id };
          const doc = a.file ? { id: uploaded.current!.id } : null;
          const base = { cession_id: c.id, paid_on: a.paid_on, amount_received: a.amount_received, ...(doc ? { finance_document_id: doc.id } : {}) };
          if (sheet === "release") await recordCessionRelease(base); else await recordCessionPayout({ ...base, ...(a.retained_amount ? { retained_amount: a.retained_amount } : {}) });
        }, sheet === "release" ? "Retención liberada." : "Liquidación registrada.");
      }} /> : null}
      {openRow && confirm ? <ConfirmDialog title={confirm.kind === "convert" ? "Es la liquidación del factoring" : confirm.kind === "undo" ? "Deshacer la cesión" : confirm.kind === "payout" ? "Quitar liquidación" : "Quitar pago del cliente"}
        lines={confirm.kind === "convert" ? ["Ese pago no era del cliente: era el depósito del factoring.", "Se quita de los pagos del cliente y se registra como la liquidación, con el mismo monto y fecha. Se puede deshacer quitando la liquidación."] : confirm.kind === "undo" ? ["La factura vuelve a ser una factura normal. Si ya tiene liquidaciones, quítalas primero."] : confirm.kind === "payout" ? ["Se quita esa liquidación o liberación y vuelve a faltar lo que el factoring debía depositar."] : ["Se quita ese pago del cliente. Queda en el Registro."]}
        requireReason={confirm.kind !== "pay" && confirm.kind !== "convert"} reasonMax={500} confirmLabel={confirm.kind === "convert" ? "Sí, es la liquidación" : "Quitar"} onCancel={() => setConfirm(null)} onConfirm={(reason) => {
          const c = confirm; setConfirm(null);
          if (c.kind === "undo") void act(openRow, () => undoInvoiceCession(openRow.cesion!.id, openRow.cesion!.version, reason), "Cesión deshecha.").then((e) => e && setFixError(e));
          else if (c.kind === "convert") void act(openRow, () => convertPaymentToPayout(c.id), "Listo: quedó como liquidación.").then((e) => e && setFixError(e));
          else if (c.kind === "payout") void act(openRow, () => removeCessionPayout(c.id, reason), "Liquidación quitada.").then((e) => e && setFixError(e));
          else void act(openRow, () => markInvoiceUnpaid({ invoice_id: openRow.id, invoice_version: openRow.version, payment_id: c.id }), "Pago quitado.").then((e) => e && setFixError(e));
        }} /> : null}
      {openRow?.cesion && cessionViewer ? <DocViewer title={`Cesión · factura ${openRow.folio}`} docs={openRow.cesion.documents as FinDocument[]} docId={cessionViewer} onSelect={setCessionViewer} onClose={() => setCessionViewer(null)} /> : null}
      {history && openRow ? <RegistroPanel subject={{ kind: "invoice", id: openRow.id }} title={`Factura ${openRow.folio}`} onClose={() => setHistory(false)} /> : null}
      {viewerRow ? <DocViewer title={`Factura ${viewerRow.folio}`} docs={viewerRow.documents} docId={viewer!.docId} busy={pending.has(viewerRow.id)} onSelect={(docId) => setViewer({ rowId: viewerRow.id, docId })} onClose={() => setViewer(null)}
        onAttach={(f) => attach(viewerRow, f)} onRemove={(d) => setRemovingDoc({ r: viewerRow, d })} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.r, removingDoc.d, r)} /> : null}
    </>
  );
}

export function FacturasVenta({ id, navigate }: { id?: string | null; navigate: (s: CrmSection, id?: string | null) => void }) {
  const [state, reload, , patch] = useResource(fetchVentaInvoices);
  return <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} /></div>} errorTitle="No se pudieron cargar las facturas de venta">{(d) => <Body routeId={id ?? null} data={d} patch={patch} reload={reload} navigate={navigate} />}</ResourceGate>;
}
