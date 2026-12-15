/**
 * «Gastos» · Finanzas desde cero: every outflow once. Six columns, one line per expense, a sticky header and totals;
 * the rest (neto, exento, IVA, supplier, origin) is one click away. «Pagó con» is edited in the cell.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { Badge, ConfirmDialog, Drawer, fmtDate, ResourceGate, SearchInput, Segmented, Skeleton, toast } from "../../ui";
import { useResource } from "../../useResource";
import { allocatePurchase, fetchFinanceOcs, fetchFinanceSupplierOrders, removeExpense, upsertExpense, upsertSupplierOrder, type UpsertExpenseArgs, type UpsertSupplierOrderArgs } from "../financeApi";
import { applyBulk, undoBulk, type BulkRow } from "./bulkApply";
import { BulkBar, type BulkFailure } from "./BulkBar";
import { plainError } from "./plainError";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { DocViewer } from "./DocViewer";
import { QuitadasPanel, RegistroPanel } from "./RegistroPanel";
import { DocCell } from "./DocCell";
import { FinTable, type Col } from "./FinTable";
import { canSetPaidBy, GastoDetail } from "./GastoDetail";
import { GastoSheet } from "./GastoSheet";
import { singlePayer, fetchGastos, linkOrderDocument, unlinkOrderDocument, restoreDocument, restoreExpense, restoreSupplierOrder, removeSupplierOrder, addRowPayment, removeRowPayment, type RowPayment, type PaymentLine, setPaidBy, setPaidOn, type GastoRow, type PaidSubject, type GastosData, type PaidBy } from "./gastosApi";
import { ImportacionesSection } from "../FinanzasImportaciones";
import { fxReceiptText, PedidoSheet, type PedidoInit } from "./PedidoSheet";
import { PaymentSheet, type PaymentArgs } from "./PaymentSheet";
import { hasPayments, paidByDerived, partlyPaidText, payable } from "./paymentCalc";
import { clientName, docSubject, filterGastos, groupGastos, paidByLine, shortName, type Chip, type View } from "./gastosCalc";
import { PaidOnCell } from "./PaidOnCell";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { clp, quoteRef } from "./plataCalc";
import type { FinDocument } from "./plataApi";
import { useWrites } from "./useWrites";

type Navigate = (section: CrmSection, id?: string | null) => void;
const PAID_LABEL: Record<PaidBy, string> = { sebastian: "Sebastián", tatiana: "Tatiana" };
const todayISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
const subjectKind = (r: GastoRow) => docSubject(r)!.kind as PaidSubject;
const subjectId = (r: GastoRow) => docSubject(r)!.id;
const isManual = (r: GastoRow) => r.source === "manual" && !!r.refs.expense_id;

function Body({ routeId, data, navigate, patch, reload, refreshing, onQuitadas }: { routeId: string | null; onQuitadas: () => void; data: GastosData; navigate: Navigate; patch: (c: (d: GastosData) => GastosData) => void; reload: () => void; refreshing: boolean }) {
  const { run, pending } = useWrites<GastosData>(data, patch, reload);
  // A link from Mi plata can open the page already filtered: #/finanzas/gastos?ver=paga_tatiana
  const [chip, setChip] = useState<Chip>(() => {
    const v = new URLSearchParams(window.location.hash.split("?")[1] ?? "").get("ver");
    return v && ["paga_sebastian", "paga_tatiana", "paga_falta", "estimado", "empresa", "sinpago", "sinarchivo"].includes(v) ? (v as Chip) : "todos";
  });
  const [q, setQ] = useState("");
  const [wide, setWide] = useState(false);
  const rows = data.rows;
  const [openId, setOpenState] = useState<string | null>(null);
  // The open row lives in the address (#/finanzas/gastos/<id>): Back closes it, a reload keeps it, a purchase invoice from Facturas lands here.
  const matchRoute = (id: string) => rows.find((r) => { const s = docSubject(r); return s?.id === id || r.refs.purchase_document_ids.includes(id); })?.id ?? null;
  const setOpenId = (rowId: string | null) => {
    setOpenState(rowId);
    const sid = rowId ? docSubject(rows.find((r) => r.id === rowId)!)?.id ?? null : null;
    if (!rowId || (sid && routeId !== sid)) navigate("fin-gastos", sid);
  };
  useEffect(() => { if (routeId && rows.length) setOpenState(matchRoute(routeId)); else if (!routeId) setOpenState(null); // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [routeId, rows.length > 0]);
  const [sheet, setSheet] = useState<{ edit?: string } | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewer, setViewer] = useState<{ rowId: string; docId: string } | null>(null);
  const [registro, setRegistro] = useState<{ subject?: { kind: string; id: string }; title?: string } | null>(null);
  const [removing, setRemoving] = useState<GastoRow | null>(null);
  const [pedido, setPedido] = useState<PedidoInit | null>(null);
  const [importaciones, setImportaciones] = useState(false);
  const [paying, setPaying] = useState<GastoRow | null>(null);
  const [payError, setPayError] = useState<string | null>(null);
  const [removingOrder, setRemovingOrder] = useState<GastoRow | null>(null);
  const [removingPay, setRemovingPay] = useState<{ r: GastoRow; group: string } | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ r: GastoRow; d: FinDocument } | null>(null);
  const shown = useMemo(() => filterGastos(rows, chip, q), [rows, chip, q]);
  const t = data.totals;
  const pl = paidByLine(t);
  const filtered = chip !== "todos" || q.trim() !== "";
  const totalShown = filtered ? shown.reduce((a, r) => a + r.total, 0) : t.total;
  const [view, setView] = useState<View>("tabla");
  const open = rows.find((r) => r.id === openId) ?? null;
  const viewerRow = viewer ? rows.find((r) => r.id === viewer.rowId) ?? null : null;
  const count = (c: Chip) => filterGastos(rows, c, "").length;
  const sinArchivo = rows.filter((r) => r.documents.length === 0 && docSubject(r)).length;
  const reviewOf = (r: GastoRow) => data.reviews?.find((v) => v.order_id === r.refs.supplier_order_id || r.refs.purchase_document_ids.includes(v.purchase_document_id));

  const mapRow = (id: string, f: (r: GastoRow) => GastoRow) => (d: GastosData): GastosData => ({ ...d, rows: d.rows.map((r) => (r.id === id ? f(r) : r)) });
  // «Falta dato» row by row, fast: picked rows, one command per row, the failures listed and the rest done.
  const [sel, setSel] = useState<ReadonlySet<string>>(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [failures, setFailures] = useState<BulkFailure[]>([]);
  const [caseChoices, setCaseChoices] = useState<Array<{ id: string; label: string }> | null>(null);
  const pickable = (r: GastoRow) => canSetPaidBy(r) && !hasPayments(r);
  // Only what is on screen is picked: a row hidden by the filter is never touched.
  const picked = shown.filter((r) => sel.has(r.id));
  const hiddenSel = sel.size - picked.length;
  const purchaseOf = (r: GastoRow) => (!r.case && r.refs.purchase_document_ids[0]) || null;
  const assignable = picked.filter((r) => purchaseOf(r)).length;
  useEffect(() => { if ((assignable > 0 || pedido) && !caseChoices) void fetchFinanceOcs().then((d) => setCaseChoices(d.items.map((c) => ({ id: c.opportunity_id, label: `${c.org_name ?? c.title}${quoteRef(c.title) ? ` · ${quoteRef(c.title)}` : ""}` })))).catch(() => setCaseChoices([])); }, [assignable, pedido, caseChoices]);
  const toggleRow = (r: GastoRow) => setSel((s) => { const n = new Set(s); if (n.has(r.id)) n.delete(r.id); else n.add(r.id); return n; });
  const toggleAll = () => setSel((s) => { const ids = shown.filter(pickable).map((r) => r.id); const all = ids.every((i) => s.has(i)); const n = new Set(s); ids.forEach((i) => (all ? n.delete(i) : n.add(i))); return n; });
  const bulkPay = async (by: PaidBy | undefined, on: string | undefined) => {
    const targets = picked.filter(pickable);
    const bulk = targets.map((r): BulkRow => ({ id: r.id, kind: subjectKind(r), subjectId: subjectId(r), version: r.version, paid_by: singlePayer(r.paid_by) || null, paid_on: r.paid_on }));
    const steps = (by ? 1 : 0) + (on ? 1 : 0);
    setBulkBusy(true); setFailures([]); setProgress({ done: 0, total: targets.length });
    patch((d) => ({ ...d, rows: d.rows.map((r) => (picked.some((x) => x.id === r.id) && pickable(r) ? { ...r, ...(by ? { paid_by: by } : {}), ...(on ? { paid_on: on } : {}), version: r.version + steps } : r)) }));
    const res = await applyBulk(bulk, { ...(by ? { paid_by: by } : {}), ...(on ? { paid_on: on } : {}) }, { setPaidBy, setPaidOn }, plainError, (done) => setProgress({ done, total: targets.length }));
    setBulkBusy(false); setProgress(null);
    const nameOf = (id: string) => { const r = rows.find((x) => x.id === id); return r ? shortName(r) : id; };
    setFailures(res.failed.map((f) => ({ name: nameOf(f.row.id), reason: f.reason })));
    setSel(new Set([...sel].filter((id) => !picked.some((x) => x.id === id)).concat(res.failed.map((f) => f.row.id))));
    reload();
    if (res.done.length) toast(`${res.done.length} ${res.done.length === 1 ? "fila guardada" : "filas guardadas"}${res.failed.length ? `, ${res.failed.length} con problema` : ""}.`, res.failed.length ? "bad" : "good",
      { action: { label: "Deshacer", onClick: () => void undoBulk(res.applied, { setPaidBy, setPaidOn }).then((bad) => { toast(bad ? `Se deshizo, pero ${bad} filas no volvieron: revísalas.` : "Se deshizo.", bad ? "bad" : "good"); reload(); }) }, sticky: true });
  };
  const bulkCase = async (caseId: string) => {
    const targets = picked.filter((r) => purchaseOf(r));
    setBulkBusy(true); setFailures([]); setProgress({ done: 0, total: targets.length });
    const bad: BulkFailure[] = []; const ok: GastoRow[] = []; let n = 0;
    for (const r of targets) {
      try { await allocatePurchase({ purchase_document_id: purchaseOf(r)!, allocations: [{ opportunity_id: caseId, share: 1 }] }); ok.push(r); } catch (e) { bad.push({ name: shortName(r), reason: plainError(e) }); }
      setProgress({ done: ++n, total: targets.length });
    }
    setBulkBusy(false); setProgress(null); setFailures(bad);
    setSel(new Set([...sel].filter((id) => !picked.some((x) => x.id === id)).concat(targets.filter((r) => !ok.includes(r)).map((r) => r.id))));
    reload();
    if (ok.length) toast(`${ok.length} ${ok.length === 1 ? "compra asignada" : "compras asignadas"} al caso. Para cambiarlo, abre la compra.`, bad.length ? "bad" : "good");
  };
  const sayPayer = (e: React.KeyboardEvent<HTMLElement>, r: GastoRow): boolean => {
    const k = e.key.toLowerCase();
    if ((k !== "s" && k !== "t") || e.ctrlKey || e.metaKey || e.altKey || !pickable(r)) return false;
    // Move on first: the row may leave the filtered list once it has a payer.
    const next = (e.currentTarget.nextElementSibling ?? e.currentTarget.previousElementSibling) as HTMLElement | null;
    void changePaidBy(r, k === "s" ? "sebastian" : "tatiana", true); if (next !== e.currentTarget) next?.focus();
    return true;
  };
  const changePaidBy = (r: GastoRow, p: PaidBy | null, undo = false) => run(r.id, mapRow(r.id, (x) => ({ ...x, paid_by: p, version: x.version + 1 })), () => setPaidBy(subjectKind(r), subjectId(r), r.version, p), p ? `Pagado con: ${PAID_LABEL[p]}.` : "Pagado con: falta dato.", undo ? { undo: { label: "Deshacer", run: () => void run(r.id, mapRow(r.id, (x) => ({ ...x, paid_by: r.paid_by ?? null, version: x.version + 1 })), () => setPaidBy(subjectKind(r), subjectId(r), r.version + 1, singlePayer(r.paid_by) || null), "Se deshizo."), }, sticky: true } : {});
  const changePaidOn = (r: GastoRow, day: string | null) => run(r.id, mapRow(r.id, (x) => ({ ...x, paid_on: day, version: x.version + 1 })), () => setPaidOn(subjectKind(r), subjectId(r), r.version, day), day ? "Fecha de pago guardada." : "Fecha de pago quitada.");
  const attach = (r: GastoRow, file: File) => {
    const s = docSubject(r);
    const problem = docProblem(file);
    if (!s) return;
    if (problem) { toast(problem, "bad"); return; }
    const kind = s.kind === "purchase_document" ? "factura" : "otro";
    const temp: FinDocument = { id: `tmp-${Date.now()}`, kind, filename: file.name, content_type: file.type, byte_size: file.size, attached_at: new Date().toISOString(), attached_by: "" };
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: [...x.documents, temp] })), () => attachDocument(s.kind, s.id, file, kind), "Archivo adjuntado.");
  };
  const dropDoc = (r: GastoRow, d: FinDocument, reason: string) => {
    setRemovingDoc(null);
    void run(r.id, mapRow(r.id, (x) => ({ ...x, documents: x.documents.filter((y) => y.id !== d.id) })), () => removeDocument(d.id, reason), "Archivo quitado.", { undo: { label: "Deshacer", run: () => void run(r.id, (x) => x, () => restoreDocument(d.id), "Archivo devuelto.") } });
  };
  const save = async (args: UpsertExpenseArgs) => {
    const existing = sheet?.edit ? rows.find((r) => r.id === sheet.edit) : undefined;
    const id = existing?.id ?? `tmp-${Date.now()}`;
    setSaving(true); setSheetError(null);
    const fields = { description: args.expense_notes ?? args.category, total: args.amount_clp, paid_by: (args.paid_by === "sebastian" || args.paid_by === "tatiana" ? args.paid_by : null) as PaidBy | null, date: args.month };
    const optimistic = existing ? mapRow(id, (x) => ({ ...x, ...fields, version: x.version + 1 })) : (d: GastosData): GastosData => ({
      ...d, rows: [{ id, kind: "empresa", date: args.month, supplier: null, description: args.expense_notes ?? args.category, currency: "CLP", neto: null, exento: null, iva: null, total: args.amount_clp,
        amount_kind: "manual", case: null, paid_by: fields.paid_by, paid_on: null, paid: null, estado: "sin_fecha_de_pago", group: "empresa", estimado: false, version: 1, source: "manual",
        refs: { supplier_order_id: null, purchase_document_ids: [], expense_id: id, tax_giro_id: null, transfer_id: null }, allocated_clp: 0, pending_clp: args.amount_clp, documents: [] }, ...d.rows] });
    const err = await run(id, optimistic, () => upsertExpense(args), existing ? "Gasto guardado." : "Gasto agregado.", { inline: true });
    setSaving(false);
    if (err) setSheetError(err); else setSheet(null);
  };
  const savePedido = async (args: UpsertSupplierOrderArgs) => {
    setSaving(true); setSheetError(null);
    let said: string | null = null;
    const err = await run("pedido", (d) => d, async () => { const rec = await upsertSupplierOrder(args); said = fxReceiptText(rec); return rec; }, "Pedido guardado.", { inline: true });
    setSaving(false);
    if (!err && said) toast(said, "good");
    if (err) setSheetError(err); else setPedido(null);
  };
  const withPaid = (r: GastoRow, payments: RowPayment[]): GastoRow => {
    const paid = Math.min(r.total, payments.reduce((a, p) => a + p.amount_clp, 0));
    return { ...r, payments, pagado_clp: paid, pagado_en_parte: paid > 0 && paid < r.total };
  };
  // A retry after a failed payment reuses the receipt already uploaded: it must not be attached twice.
  const receipt = useRef<{ file: File; id: string } | null>(null);
  const pay = async (a: PaymentArgs) => {
    const lines = a.lines;
    const temp = (l: PaymentLine): RowPayment => ({ id: `tmp-${Date.now()}-${l.subject_id}`, payment_group: `tmp-${Date.now()}`, paid_on: a.paid_on, amount_clp: l.amount_clp, paid_by: a.paid_by ?? null, document_id: null, subject_kind: l.subject_kind, subject_id: l.subject_id });
    const optimistic = (d: GastosData): GastosData => ({ ...d, rows: d.rows.map((r) => { const l = lines.find((x) => x.subject_id === docSubject(r)?.id); return l ? withPaid(r, [...(r.payments ?? []), temp(l)]) : r; }) });
    setSaving(true); setPayError(null);
    const first = docSubject(a.firstRow)!;
    const err = await run("pay", optimistic, async () => {
      // The receipt must be on one of the rows before the payment can point at it.
      if (a.file && receipt.current?.file !== a.file) receipt.current = { file: a.file, id: (await attachDocument(first.kind, first.id, a.file, "comprobante")).id };
      const doc = a.file ? { id: receipt.current!.id } : null;
      await addRowPayment({ paid_on: a.paid_on, ...(a.paid_by ? { paid_by: a.paid_by } : {}), ...(doc ? { finance_document_id: doc.id } : {}), lines });
    }, lines.length > 1 ? `Pago guardado en ${lines.length} filas.` : "Pago guardado.", { inline: true });
    setSaving(false);
    if (err) setPayError(err); else { receipt.current = null; setPaying(null); }
  };
  const dropPayment = (r: GastoRow, group: string) => {
    setRemovingPay(null);
    void run(r.id, mapRow(r.id, (x) => withPaid(x, (x.payments ?? []).filter((p) => p.payment_group !== group))), () => removeRowPayment(group), "Pago quitado.");
  };
  const dropOrder = (r: GastoRow, reason: string) => {
    setRemovingOrder(null); setOpenId(null);
    const id = r.refs.supplier_order_id!;
    const undo = { label: "Deshacer", run: () => void run(r.id, (d) => d, () => restoreSupplierOrder(id, r.version + 1), "Pedido devuelto.") };
    void run(r.id, (d) => ({ ...d, rows: d.rows.filter((x) => x.id !== r.id) }), () => removeSupplierOrder(id, r.version, reason), "Pedido quitado.", { undo });
  };
  const remove = (r: GastoRow, reason: string) => {
    setRemoving(null); setOpenId(null);
    const undo = { label: "Deshacer", run: () => void run(r.id, (d) => d, () => restoreExpense(r.refs.expense_id!, r.version + 1), "Gasto devuelto.") };
    void run(r.id, (d) => ({ ...d, rows: d.rows.filter((x) => x.id !== r.id) }), () => removeExpense({ expense_id: r.refs.expense_id!, expected_version: r.version, reason }), "Gasto quitado.", { undo });
  };
  const decide = (r: GastoRow, kind: "factura" | "distinta") => {
    const v = reviewOf(r);
    if (!v) return;
    let made: { link_id?: string; version?: number } = {};
    const undo = { label: "Deshacer", run: () => { if (made.link_id) void run(r.id, (d) => d, () => unlinkOrderDocument(made.link_id!, made.version ?? 1), "Decisión deshecha."); } };
    void run(r.id, (d) => ({ ...d, reviews: d.reviews?.filter((x) => x !== v) }), async () => { made = (await linkOrderDocument(v.order_id, v.purchase_document_id, kind)) as typeof made; }, kind === "distinta" ? "Guardado: son compras distintas." : "Guardado: es la misma compra.", { undo });
  };

  const cols: Col<GastoRow>[] = [
    { key: "fecha", label: "Fecha", width: "6.5rem", cell: (r) => (r.date ? fmtDate(r.date) : <span className="text-ink-faint">sin fecha</span>) },
    { key: "que", label: "Qué", cell: (r) => <span className="inline-flex max-w-[10rem] flex-col align-middle leading-tight"><span className="truncate" title={[r.supplier, r.description].filter(Boolean).join(" · ")}>{shortName(r)}</span>{r.estado === "estimado" || r.estado === "aduana" || r.estado === "por_pagar" || r.pagado_en_parte || r.descuento || reviewOf(r) ? <span className="mt-0.5 flex gap-1">{r.estado === "estimado" ? <Badge tone="warn">estimado</Badge> : r.estado === "aduana" ? <Badge tone="warn">aduana</Badge> : r.estado === "por_pagar" ? <Badge tone="warn">por pagar</Badge> : null}{r.pagado_en_parte ? <Badge tone="warn">pagado en parte</Badge> : null}{r.descuento ? <Badge tone="warn">descuento, no salió plata</Badge> : null}{reviewOf(r) ? <Badge tone="warn">¿misma compra?</Badge> : null}</span> : null}</span>, total: `Total (${shown.length})` },
    { key: "para", label: "Para", cell: (r) => (r.case ? <span className="inline-block max-w-[6rem] truncate align-middle" title={r.case.title}>{clientName(r.case)}</span> : r.kind === "caso" ? (purchaseOf(r) ? <button type="button" title="Elegir el caso de esta compra" className="rounded-full underline-offset-2 hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-accent" onClick={(e) => { e.stopPropagation(); setSel(new Set([r.id])); }}><Badge tone="bad">sin caso · asignar</Badge></button> : <Badge tone="bad">sin caso</Badge>) : <span className="text-ink-muted">{r.kind === "empresa" ? "Gasto de la empresa" : r.kind === "impuesto" ? "Impuesto" : "Retiro"}</span>) },
    ...(wide ? [
      { key: "neto", label: "Neto", align: "right" as const, cell: (r: GastoRow) => (r.neto === null ? <span className="text-ink-faint">sin dato</span> : clp(r.neto)) },
      { key: "exento", label: "Exento", align: "right" as const, cell: (r: GastoRow) => (r.exento === null ? <span className="text-ink-faint">sin dato</span> : clp(r.exento)) },
      { key: "iva", label: "IVA", align: "right" as const, cell: (r: GastoRow) => (r.iva === null ? <span className="text-ink-faint">sin dato</span> : clp(r.iva)) },
    ] : []),
    { key: "total", label: "Total con IVA", align: "right", cell: (r) => <span className={r.estado === "estimado" || r.estado === "aduana" ? "italic text-ink-faint" : ""}>{clp(r.total)}{partlyPaidText(r) ? <span className="block text-[11px] font-normal not-italic text-warn">{partlyPaidText(r)}</span> : null}</span>, total: clp(totalShown) },
    { key: "paga", label: "Pagó con", cell: (r) => hasPayments(r) ? <span title="Sale de los pagos de la fila">{paidByDerived(r)}</span> : canSetPaidBy(r) ? (
      <span onClick={(e) => e.stopPropagation()}>
        <select aria-label={`Pagado con, ${shortName(r)}`} value={singlePayer(r.paid_by)} disabled={pending.has(r.id)} onChange={(e) => void changePaidBy(r, (e.target.value || null) as PaidBy | null)}
          className={`h-7 rounded-md border border-transparent bg-transparent px-1 text-[13px] hover:border-line-strong focus-visible:border-brand-600 ${r.paid_by ? "" : "text-ink-faint"}`}>
          <option value="">falta dato</option>
          {(Object.keys(PAID_LABEL) as PaidBy[]).map((p) => <option key={p} value={p}>{PAID_LABEL[p]}</option>)}
        </select>
      </span>) : r.paid && r.paid.sebastian > 0 && r.paid.sin_dato === 0 ? <span title="Lo separado de una entrega de Sebastián">Sebastián (entrega)</span> : <span className="text-ink-faint" title="Viene del SII sin pedido ni gasto que guarde quién pagó">falta dato</span> },
    { key: "pagado", label: "Pagado el", width: "7.5rem", cell: (r) => <PaidOnCell value={r.paid_on} editable={canSetPaidBy(r)} max={todayISO()} label={shortName(r)} disabled={pending.has(r.id)} onChange={(day) => void changePaidOn(r, day)} /> },
    { key: "doc", label: "Comprobante", cell: (r) => <DocCell docs={r.documents} onOpen={(d) => setViewer({ rowId: r.id, docId: d.id })} onAttach={docSubject(r) ? (f) => attach(r, f) : undefined} disabled={pending.has(r.id)} /> },
  ];
  const CHIPS: Array<[Chip, string]> = [["todos", "Todos"], ["paga_falta", "Falta dato"], ["caso", "Compras para un cliente"], ["sincaso", "Sin caso"], ["empresa", "Gastos de la empresa"], ["impuesto", "Impuestos"], ["retiro", "Retiros de Tati"], ["sinpago", "Sin fecha de pago"]];

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Gastos</h2>
        <button type="button" aria-pressed={chip === "sinarchivo"} onClick={() => setChip(chip === "sinarchivo" ? "todos" : "sinarchivo")} className={`min-h-8 rounded-full border px-2.5 text-[12px] font-semibold ${sinArchivo ? "border-warn/40 bg-warn-bg text-warn" : "border-line text-ink-muted"} ${chip === "sinarchivo" ? "ring-2 ring-brand-600" : ""}`}>{sinArchivo} sin comprobante</button>
        <button type="button" onClick={() => onQuitadas()} className="min-h-8 rounded-full border border-line px-2.5 text-[12px] font-semibold text-ink-muted hover:text-ink">Mostrar quitadas</button>
        {refreshing ? <span role="status" className="text-[12px] text-ink-faint">Actualizando…</span> : null}
        <label className="flex items-center gap-1.5 text-[12px] text-ink-muted"><input type="checkbox" checked={wide} onChange={(e) => setWide(e.target.checked)} /> Ver neto, exento e IVA</label>
        <span className="flex-1" />
        <SearchInput value={q} onChange={setQ} label="Buscar un gasto" placeholder="Buscar…" className="!h-9 sm:!w-64" />
        <details className="relative">
          <summary className="inline-flex min-h-9 cursor-pointer list-none items-center rounded-md bg-brand-600 px-3 text-[13px] font-semibold text-on-solid hover:bg-brand-700">+ Agregar</summary>
          <div className="absolute right-0 z-30 mt-1 flex w-60 flex-col rounded-md border border-line bg-canvas-raised p-1 shadow-lg text-[13px]">
            {([["Gasto de la empresa", () => { setSheetError(null); setSheet({}); }], ["Pedido a proveedor", () => { setSheetError(null); setPedido({}); }], ["Importación (asignar a ventas)", () => setImportaciones(true)]] as Array<[string, () => void]>).map(([l, f]) => (
              <button key={l} type="button" onClick={(e) => { (e.currentTarget.closest("details") as HTMLDetailsElement).open = false; f(); }} className="rounded px-3 py-2 text-left hover:bg-canvas-sunken">{l}</button>
            ))}
          </div>
        </details>
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5" role="group" aria-label="Filtrar gastos">
        {CHIPS.map(([id, label]) => (
          <button key={id} type="button" aria-pressed={chip === id} onClick={() => setChip(id)}
            className={`min-h-8 rounded-full border px-3 text-[13px] font-semibold transition-colors ${chip === id ? "border-brand-600 bg-brand-50 text-accent-strong" : "border-line bg-canvas-raised text-ink-muted hover:text-ink"}`}>
            {label} <span className="tabular-nums">({count(id)})</span>
          </button>
        ))}
      </div>
      <section aria-label="Plata que salió" className="mt-3 rounded-lg border border-line bg-canvas-raised px-5 py-3">
        <p className="text-[12px] text-ink-muted">Plata que salió <span className="text-ink-faint">({t.dinero_salido.count})</span></p>
        <p className="text-[28px] font-bold tabular-nums leading-tight text-ink">{clp(t.dinero_salido.total)}</p>
        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
          {([["pagado", "Pagado, con fecha o comprobante", t.estado.pagado], ["sin_fecha_de_pago", "Con factura, sin fecha de pago", t.estado.sin_fecha_de_pago]] as Array<[Chip, string, { total: number; count: number }]>).map(([k, label, m]) => (
            <button key={k} type="button" aria-pressed={chip === k} onClick={() => setChip(chip === k ? "todos" : k)} className="min-w-0 text-left">
              <span className="block text-[12px] text-ink-muted">{label} <span className="text-ink-faint">({m.count})</span></span>
              <span className="block text-[18px] font-semibold tabular-nums text-ink">{clp(m.total)}</span>
            </button>
          ))}
        </div>
        <p className="mt-2 flex flex-wrap items-baseline gap-x-1.5 gap-y-1 border-t border-line pt-2 text-[12px] text-ink-muted">Quién pagó, fila por fila (con IVA):
          {([["paga_sebastian", "Sebastián", pl.sebastian, "text-ink"], ["paga_tatiana", "Tatiana", pl.tatiana, "text-ink"], ["paga_falta", "falta dato", pl.sin_dato, "text-warn"]] as Array<[Chip, string, number, string]>).map(([k, label, v, tone], i) => (
            <span key={k}>{i ? "+ " : ""}<button type="button" aria-pressed={chip === k} onClick={() => setChip(chip === k ? "todos" : k)} className={`rounded px-1 font-semibold underline-offset-2 hover:underline ${chip === k ? "bg-brand-50 text-accent-strong" : ""}`}>{label} <b className={`tabular-nums ${tone}`}>{clp(v)}</b></button></span>
          ))}
          = <b className="tabular-nums text-ink">{clp(pl.sum)}</b>{pl.agrees ? "" : <span className="text-bad"> (no cuadra con lo que salió)</span>}
          {pl.sin_dato > 0 ? <span className="basis-full text-ink-faint">Los de «falta dato» no tienen «pagó con»: abre la fila y elige quién pagó.</span> : null}
        </p>
      </section>
      <section aria-label="Lo que no salió todavía" className="mt-2 flex flex-wrap items-stretch gap-x-6 gap-y-2 rounded-lg border border-dashed border-line px-5 py-2">
        {([["por_pagar", "Por pagar", t.estado.por_pagar], ["estimado", "Estimado", t.estado.estimado], ["aduana", "Valor declarado en aduana (no es un pago)", t.estado.aduana], ["notas", "Notas de crédito", t.notas_credito]] as Array<[Chip, string, { total: number; count: number }]>).map(([k, label, m]) => (
          <button key={k} type="button" aria-pressed={chip === k} onClick={() => setChip(chip === k ? "todos" : k)} className="min-w-0 text-left">
            <span className="block text-[12px] text-ink-muted">{label} <span className="text-ink-faint">({m.count})</span></span>
            <span className="block text-[16px] font-semibold tabular-nums text-ink-muted">{clp(m.total)}</span>
          </button>
        ))}
      </section>
      <div className="mt-2"><Segmented<View> label="Vista" value={view} onChange={setView} options={[{ value: "tabla", label: "Tabla" }, { value: "tipo", label: "Por tipo" }, { value: "caso", label: "Por caso" }]} /></div>
      <BulkBar hidden={hiddenSel} n={picked.length} totalClp={picked.reduce((a, r) => a + r.total, 0)} today={todayISO()} busy={bulkBusy} progress={progress} failures={failures} caseChoices={caseChoices} assignable={assignable}
        onPay={(by, on) => void bulkPay(by, on)} onAssign={(id) => void bulkCase(id)} onClear={() => { setSel(new Set()); setFailures([]); }} />
      <p className="mt-2 text-[12px] text-ink-muted">El «Total» de la tabla ({clp(t.total)}) suma todas las filas, también las que no salieron (estimado, aduana, por pagar, notas de crédito). «Plata que salió» ({clp(t.dinero_salido.total)}) es solo lo pagado.</p>
      <div className="mt-3 space-y-4">
        {groupGastos(shown, view).map((g) => (
          <section key={g.key} aria-label={g.title || "Gastos"}>
            {g.title ? <h3 className="mb-1 flex items-baseline gap-2 text-[14px] font-bold text-ink">{g.title} <span className="text-[12px] font-normal text-ink-muted">{g.rows.length} · {clp(g.rows.reduce((a, r) => a + r.total, 0))}</span></h3> : null}
            <FinTable label={g.title || "Gastos"} selection={{ selected: sel, canSelect: pickable, onToggle: toggleRow, onToggleAll: toggleAll }} onRowKey={sayPayer} cols={view === "tabla" ? cols : cols.map((c) => ({ ...c, total: undefined }))} rows={g.rows} rowKey={(r) => r.id} onOpen={(r) => setOpenId(r.id)} rowClass={(r) => (pending.has(r.id) ? "opacity-60" : "")} maxHeight={view === "tabla" ? "calc(100vh - 28rem)" : "none"}
              empty="No hay gastos con ese filtro." />
          </section>
        ))}
        {shown.length === 0 ? <FinTable label="Gastos" cols={cols} rows={[]} rowKey={(r) => r.id} empty="No hay gastos con ese filtro." /> : null}
      </div>
      {sheet ? <GastoSheet key={sheet.edit ?? "new"} today={todayISO()} existing={sheet.edit ? rows.find((r) => r.id === sheet.edit) : undefined} busy={saving} error={sheetError} onClose={() => setSheet(null)} onSave={save} /> : null}
      {open && !sheet ? (
        <GastoDetail r={open} review={reviewOf(open)} pending={pending.has(open.id)} onClose={() => setOpenId(null)} onPaidBy={(p) => void changePaidBy(open, p)}
          onEdit={isManual(open) ? () => { setSheetError(null); setSheet({ edit: open.id }); } : undefined} onRemove={isManual(open) ? () => setRemoving(open) : undefined}
          onAttach={(f) => attach(open, f)} onOpenDoc={(d) => { setOpenId(null); setViewer({ rowId: open.id, docId: d.id }); }} onHistory={() => { const sj = docSubject(open); setOpenId(null); setRegistro({ subject: sj ? { kind: sj.kind, id: sj.id } : undefined, title: shortName(open) }); }} onRemoveDoc={(d) => setRemovingDoc({ r: open, d })} onReview={(k) => decide(open, k)}
          onCase={(id) => navigate("fin-casos", id)}
          onEditOrder={open.refs.supplier_order_id ? () => { const id = open.refs.supplier_order_id!; setOpenId(null); void fetchFinanceSupplierOrders().then((l) => { const o = l.items.find((x) => x.order_id === id); if (o) { setSheetError(null); setPedido({ existing: o }); } else toast("No se pudo cargar el pedido.", "bad"); }).catch(() => toast("No se pudo cargar el pedido.", "bad")); } : undefined}
          onRealOrder={open.estado === "estimado" && open.case ? () => { setSheetError(null); setPedido({ caseId: open.case!.id, amountClp: open.total }); setOpenId(null); } : undefined}
          onPay={payable(open) ? () => { setPayError(null); setPaying(open); setOpenId(null); } : undefined} onRemovePayment={(g) => setRemovingPay({ r: open, group: g })}
          onRemoveOrder={open.refs.supplier_order_id ? () => setRemovingOrder(open) : undefined} />
      ) : null}
      {viewerRow ? <DocViewer title={shortName(viewerRow)} docs={viewerRow.documents} docId={viewer!.docId} busy={pending.has(viewerRow.id)} onSelect={(docId) => setViewer({ rowId: viewerRow.id, docId })} onClose={() => setViewer(null)}
        onAttach={docSubject(viewerRow) ? (f) => attach(viewerRow, f) : undefined} onRemove={(d) => setRemovingDoc({ r: viewerRow, d })} /> : null}
      {registro ? <RegistroPanel subject={registro.subject} title={registro.title} onClose={() => setRegistro(null)} onRestored={reload} /> : null}
      {pedido ? <PedidoSheet today={todayISO()} init={pedido} cases={caseChoices} busy={saving} error={sheetError} onClose={() => setPedido(null)} onSave={(a) => void savePedido(a)} /> : null}
      {importaciones ? <Drawer open onClose={() => setImportaciones(false)} width="wide" title="Importación" subtitle="Asigna las facturas de una importación a las ventas que pagaron."><ImportacionesSection /></Drawer> : null}
      {paying ? <PaymentSheet today={todayISO()} first={paying} rows={rows} busy={saving} error={payError} onClose={() => setPaying(null)} onSave={(a) => void pay(a)} /> : null}
      {removingOrder ? <ConfirmDialog title="Quitar pedido" lines={[shortName(removingOrder), "Si tiene plata separada, enlaces o pagos, no se puede quitar: el sistema dice cuál.", "Queda en el Registro y se puede devolver."]} requireReason reasonMax={500} confirmLabel="Quitar pedido" onCancel={() => setRemovingOrder(null)} onConfirm={(r) => dropOrder(removingOrder, r)} /> : null}
      {removingPay ? <ConfirmDialog title="Quitar pago" lines={[shortName(removingPay.r), "Se quita todo el pago, también de las otras filas que pagaba. Para devolverlo, regístralo de nuevo."]} confirmLabel="Quitar pago" onCancel={() => setRemovingPay(null)} onConfirm={() => dropPayment(removingPay.r, removingPay.group)} /> : null}
      {removing ? <ConfirmDialog title="Quitar gasto" lines={[shortName(removing), "La fila no se borra: queda con quién la quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemoving(null)} onConfirm={(r) => remove(removing, r)} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.r, removingDoc.d, r)} /> : null}
    </>
  );
}

export function GastosPage({ navigate, id = null }: { navigate: Navigate; id?: string | null }) {
  const [state, reload, refreshing, patch] = useResource(fetchGastos);
  const [all, setAll] = useState<false | "registro" | "quitadas">(false);
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="gastos" navigate={navigate} onRegistro={() => setAll("registro")} />
      {all === "quitadas" ? <QuitadasPanel onClose={() => setAll(false)} onRestored={reload} /> : all ? <RegistroPanel onClose={() => setAll(false)} onRestored={reload} /> : null}
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={8} /></div>} errorTitle="No se pudieron cargar los gastos">
        {(data) => <Body routeId={id} onQuitadas={() => setAll("quitadas")} data={data} navigate={navigate} patch={patch} reload={reload} refreshing={refreshing} />}
      </ResourceGate>
    </div>
  );
}
