/**
 * «Mi plata» · Finanzas desde cero: what Sebastián handed over, what it was spent on, what came back.
 * One read (`mi-plata`); every button changes the page at once and the API confirms behind it.
 */
import { useMemo, useState } from "react";
import { useAuthSession } from "../../../context/AuthSessionContext";
import type { CrmSection } from "../../crmRoute";
import { Badge, Button, ConfirmDialog, fmtDate, ResourceGate, Segmented, Skeleton, toast } from "../../ui";
import { usePrefetch, useResource } from "../../useResource";
import { fetchFinanceHoy } from "../financeApi";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { DocViewer } from "./DocViewer";
import { RegistroPanel } from "./RegistroPanel";
import { CajaBlock } from "./CajaBlock";
import { ConfirmarTodas } from "./ConfirmarTodas";
import { DocCell } from "./DocCell";
import { FinTable, type Col } from "./FinTable";
import { MiPlataArriba } from "./MiPlataArriba";
import { MiPlataDeuda } from "./MiPlataDeuda";
import { MiPlataResumen } from "./MiPlataResumen";
import { Equation, TatianaStrip } from "./MiPlataTiles";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { allocatedPatch, clp, quoteRef, confirmPage, newTransfer, removePage, restorePage, noCuentaText, STATUS_TEXT, transferTitle, type MiPlata } from "./plataCalc";
import { allocateTransfer, confirmTransfer, fetchMiPlata, fetchSepararCandidatos, removeTransfer, restoreTransfer, upsertTransfer, type FinDocument, type Transfer, type UpsertTransferArgs } from "./plataApi";
import { SepararSheet } from "./SepararSheet";
import { TransferDetail } from "./TransferDetail";
import { TransferSheet, type TransferMode } from "./TransferSheet";
import { toLine } from "./separar";
import { useWrites } from "./useWrites";

type Navigate = (section: CrmSection, id?: string | null) => void;
type Filter = "todas" | "confirmar" | "separar";

const stateBadge = (t: Transfer, desde?: string | null) => (
  <span className="inline-flex flex-col items-start gap-0.5">
    <Badge tone={t.status === "quitada" ? "bad" : t.status === "confirmada" ? "good" : "warn"}>{STATUS_TEXT[t.status]}</Badge>
    {noCuentaText(t, desde) ? <span className="text-[12px] text-ink-muted">{noCuentaText(t, desde)}</span> : null}
  </span>
);
const sum = (ts: Transfer[], f: (t: Transfer) => number) => ts.reduce((s, t) => s + f(t), 0);

function SepararLoader({ transfer, busy, error, onClose, onSave }: { transfer: Transfer; busy: boolean; error: string | null; onClose: () => void; onSave: Parameters<typeof SepararSheet>[0]["onSave"] }) {
  const [cands] = useResource(fetchSepararCandidatos);
  return <SepararSheet transfer={transfer} rows={cands.kind === "ready" ? cands.data.rows : []} rowsState={cands.kind === "ready" ? "ready" : cands.kind === "loading" ? "loading" : "error"} busy={busy} error={error} onClose={onClose} onSave={onSave} />;
}

function Body({ data, navigate, patch, reload, refreshing }: { data: MiPlata; navigate: Navigate; patch: (c: (d: MiPlata) => MiPlata) => void; reload: () => void; refreshing: boolean }) {
  const { session } = useAuthSession();
  const me = useMemo(() => session.kind === "signed_in"
    ? { id: session.profile?.id ?? session.operator.operatorId, name: session.profile?.displayName ?? session.operator.displayName } : { id: "", name: "Yo" }, [session]);
  const { run, pending } = useWrites<MiPlata>(data, patch, reload);
  const [filter, setFilter] = useState<Filter>("todas");
  const [showRemoved, setShowRemoved] = useState(false);
  const [sheet, setSheet] = useState<{ mode: TransferMode; edit?: string; partner?: "tatiana" } | null>(null);
  const [separar, setSepararId] = useState<string | null>(null);
  const [detailId, setDetailId] = useState<string | null>(null);
  const [viewer, setViewer] = useState<{ id: string; docId: string } | null>(null);
  const [removing, setRemoving] = useState<Transfer | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ t: Transfer; d: FinDocument } | null>(null);
  const [sheetError, setSheetError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const now = () => new Date().toISOString();
  const byId = (id: string | null) => data.transfers.find((t) => t.id === id) ?? null;
  const canConfirm = (t: Transfer) => t.status === "por_confirmar" && t.registered_by.id !== me.id;

  const live = data.transfers.filter((t) => t.status !== "quitada");
  const removedRows = data.transfers.filter((t) => t.status === "quitada");
  const keep = (t: Transfer) => (filter === "confirmar" ? t.status === "por_confirmar" : filter === "separar" ? t.kind === "entrega" && t.por_separar_clp > 0 : true);
  const entregas = [...live.filter((t) => t.kind === "entrega" && keep(t)), ...(showRemoved ? removedRows.filter((t) => t.kind === "entrega") : [])];
  const contadas = entregas.filter((t) => t.status === "confirmada" && t.cuenta !== false);  // the rows the totals add up
  const pagos = [...live.filter((t) => t.kind === "te_volvio" && keep(t)), ...(showRemoved ? removedRows.filter((t) => t.kind === "te_volvio") : [])];
  const tati = [...live.filter((t) => (t.kind === "retiro" || t.kind === "aporte") && keep(t)), ...(showRemoved ? removedRows.filter((t) => t.kind === "retiro" || t.kind === "aporte") : [])];
  const nConfirmar = live.filter((t) => t.status === "por_confirmar").length;
  const nSeparar = live.filter((t) => t.kind === "entrega" && t.por_separar_clp > 0).length;

  const confirm = (t: Transfer) => run(t.id, (d) => confirmPage(d, t.id, me, now()), () => confirmTransfer(t.id, t.version, "Confirmada desde Mi plata."), `${transferTitle(t)} confirmada.`);
  const confirmQuiet = (t: Transfer) => run(t.id, (d) => confirmPage(d, t.id, me, now()), () => confirmTransfer(t.id, t.version, "Confirmada desde Mi plata (Confirmar todas)."), "", { inline: true });
  const remove = (t: Transfer, reason: string) => {
    setRemoving(null);
    return run(t.id, (d) => removePage(d, t.id, me, reason, now()), () => removeTransfer(t.id, t.version, reason), `${transferTitle(t)} quitada.`,
      { undo: { label: "Deshacer", run: () => void restore({ ...t, version: t.version + 1 }) } });
  };
  const restore = (t: Transfer) => run(t.id, (d) => restorePage(d, t.id), () => restoreTransfer(t.id, t.version, "Restaurada desde Mi plata."), `${transferTitle(t)} restaurada.`);

  const save = async (args: UpsertTransferArgs) => {
    const id = args.transfer_id ?? `tmp-${Date.now()}`;
    setSaving(true); setSheetError(null);
    const optimistic = args.transfer_id
      ? (d: MiPlata) => ({ ...d, transfers: d.transfers.map((t) => t.id === id ? { ...t, partner: args.partner, direction: args.direction, date: args.transferred_on, amount_clp: args.amount_clp, paid_to: args.paid_to ?? t.paid_to, notes: args.transfer_notes ?? null, status: "por_confirmar" as const, confirmed: null, version: t.version + 1 } : t) })
      : (d: MiPlata) => newTransfer(d, { id, partner: args.partner, direction: args.direction, date: args.transferred_on, amount_clp: args.amount_clp, paid_to: args.paid_to ?? "empresa", notes: args.transfer_notes ?? null }, me, now());
    const err = await run(id, optimistic, () => upsertTransfer(args), args.transfer_id ? "Cambios guardados." : "Registrada. Falta que otra persona la confirme.", { inline: true });
    setSaving(false);
    if (err) setSheetError(err); else setSheet(null);
  };
  const saveSplit = async (t: Transfer, lines: Parameters<Parameters<typeof SepararSheet>[0]["onSave"]>[0]) => {
    setSaving(true); setSheetError(null);
    const draft = lines.map((l) => ({ amount_clp: l.amount_clp, label: l.label, kind: l.target.field.replace(/_id$/, ""), id: l.target.id }));
    const err = await run(t.id, (d) => allocatedPatch(d, t.id, draft), () => allocateTransfer(t.id, t.version, lines.map(toLine), "Separada desde Mi plata."), "Reparto guardado.", { inline: true });
    setSaving(false);
    if (err) setSheetError(err); else setSepararId(null);
  };
  const attach = (t: Transfer, file: File) => {
    const problem = docProblem(file);
    if (problem) { toast(problem, "bad"); return; }
    const temp: FinDocument = { id: `tmp-${Date.now()}`, kind: "comprobante", filename: file.name, content_type: file.type, byte_size: file.size, attached_at: now(), attached_by: me.name };
    void run(t.id, (d) => ({ ...d, transfers: d.transfers.map((x) => x.id === t.id ? { ...x, documents: [...x.documents, temp] } : x) }), () => attachDocument("partner_transfer", t.id, file, "comprobante"), "Comprobante adjuntado.");
  };
  const dropDoc = (t: Transfer, d: FinDocument, reason: string) => {
    setRemovingDoc(null);
    void run(t.id, (p) => ({ ...p, transfers: p.transfers.map((x) => x.id === t.id ? { ...x, documents: x.documents.filter((y) => y.id !== d.id) } : x) }), () => removeDocument(d.id, reason), "Archivo quitado.");
  };
  const actions = (t: Transfer) => (
    <span className="flex items-center justify-end gap-1.5" onClick={(e) => e.stopPropagation()}>
      {t.status === "quitada" ? <Button variant="quiet" onClick={() => restore(t)} disabled={pending.has(t.id)}>Restaurar</Button> : (
        <>
          {canConfirm(t) ? <Button variant="primary" onClick={() => confirm(t)} busy={pending.has(t.id)} busyLabel="Confirmando…">Confirmar</Button> : null}
          {t.kind === "entrega" ? <Button onClick={() => setSepararId(t.id)} disabled={pending.has(t.id)}>Separar</Button> : null}
          <Button variant="quiet" onClick={() => setRemoving(t)} disabled={pending.has(t.id)}>Quitar</Button>
        </>
      )}
    </span>
  );
  const rowClass = (t: Transfer) => `${t.status === "quitada" ? "text-ink-faint line-through" : ""} ${pending.has(t.id) ? "opacity-60" : ""}`;
  const docCell = (t: Transfer) => <DocCell docs={t.documents} onOpen={(d) => setViewer({ id: t.id, docId: d.id })} onAttach={t.status === "quitada" ? undefined : (f) => attach(t, f)} disabled={pending.has(t.id)} />;

  const entregaCols: Col<Transfer>[] = [
    { key: "fecha", label: "Fecha", width: "7rem", cell: (t) => fmtDate(t.date), total: <span title="No cuenta las por confirmar ni las quitadas">Total confirmado</span> },
    { key: "monto", label: "Monto", align: "right", cell: (t) => clp(t.amount_clp), total: clp(sum(contadas, (t) => t.amount_clp)) },
    { key: "estado", label: "Estado", cell: (t) => stateBadge(t, data.desde) },
    { key: "gastos", label: "Ya en gastos", align: "right", cell: (t) => clp(t.amount_clp - t.por_separar_clp), total: clp(sum(contadas, (t) => t.amount_clp - t.por_separar_clp)) },
    { key: "sin", label: "Sin asignar", align: "right", cell: (t) => (t.por_separar_clp ? <b>{clp(t.por_separar_clp)}</b> : clp(0)), total: clp(sum(contadas, (t) => t.por_separar_clp)) },
    { key: "doc", label: "Comprobante", cell: docCell },
    { key: "acc", label: "", align: "right", cell: actions },
  ];
  const pagoCols: Col<Transfer>[] = [
    { key: "fecha", label: "Fecha", width: "7rem", cell: (t) => fmtDate(t.date), total: "Total confirmado" },
    { key: "monto", label: "Monto", align: "right", cell: (t) => clp(t.amount_clp), total: clp(sum(pagos.filter((t) => t.status === "confirmada" && t.cuenta !== false), (t) => t.amount_clp)) },
    { key: "estado", label: "Estado", cell: (t) => stateBadge(t, data.desde) },
    { key: "doc", label: "Comprobante", cell: docCell },
    { key: "acc", label: "", align: "right", cell: actions },
  ];
  const tatiCols: Col<Transfer>[] = [
    { key: "fecha", label: "Fecha", width: "7rem", cell: (t) => fmtDate(t.date) },
    { key: "que", label: "Qué", cell: (t) => transferTitle(t) },
    { key: "monto", label: "Monto", align: "right", cell: (t) => clp(t.amount_clp) },
    { key: "estado", label: "Estado", cell: (t) => stateBadge(t, data.desde) },
    { key: "doc", label: "Comprobante", cell: docCell },
    { key: "acc", label: "", align: "right", cell: actions },
  ];
  const casoCols: Col<MiPlata["por_caso"][number]>[] = [
    { key: "caso", label: "Caso", total: `Total (${data.por_caso.length})`, cell: (c) => (
      <span className="whitespace-normal">
        <b className="font-semibold text-ink">{c.org_name ?? c.title}</b>
        {quoteRef(c.title) ? <span className="ml-1.5 whitespace-nowrap text-[11px] text-ink-faint">{quoteRef(c.title)}</span> : null}
      </span>) },
    { key: "compra", label: "Compra con IVA", align: "right", cell: (c) => (c.compra_clp ? clp(c.compra_clp) : "—"), total: clp(data.por_caso.reduce((a, c) => a + (c.compra_clp ?? 0), 0)) },
    { key: "gastado", label: "De tus entregas", align: "right", cell: (c) => (c.gastado_clp ? clp(c.gastado_clp) : "—"), total: clp(data.por_caso.reduce((a, c) => a + c.gastado_clp, 0)) },
    { key: "cobrado", label: "Cliente pagó", align: "right", cell: (c) => clp(c.cobrado_clp), total: clp(data.por_caso.reduce((a, c) => a + c.cobrado_clp, 0)) },
  ];
  const sheetTransfer = sheet?.edit ? byId(sheet.edit) : null;
  const sepTransfer = byId(separar);
  const detail = byId(detailId);
  const viewerT = viewer ? byId(viewer.id) : null;

  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Mi plata</h2>
        {refreshing ? <span role="status" className="text-[12px] text-ink-faint">Actualizando…</span> : null}
        <Segmented<Filter> label="Filtrar" value={filter} onChange={setFilter} options={[{ value: "todas", label: "Todas", count: live.length }, { value: "confirmar", label: "Por confirmar", count: nConfirmar }, { value: "separar", label: "Por separar", count: nSeparar }]} />
        <span className="flex-1" />
        <Button onClick={() => { setSheetError(null); setSheet({ mode: "pago" }); }}>+ Registrar pago a Sebastián</Button>
        <Button onClick={() => { setSheetError(null); setSheet({ mode: "pago", partner: "tatiana" }); }}>+ Registrar retiro de Tatiana</Button>
        <Button variant="primary" onClick={() => { setSheetError(null); setSheet({ mode: "entrega" }); }}>+ Registrar entrega</Button>
      </div>
      <CajaBlock inicio={data.desde} />
      <MiPlataArriba data={data} onChanged={reload} />
      {data.alerts.length ? (
        <div role="status" className="mt-3 rounded-lg border border-warn/30 bg-warn-bg px-4 py-2 text-[13px] text-warn">
          Plata de Sebastián en un gasto de la empresa (debería pagar un caso): {data.alerts.map((a) => `${a.label} ${clp(a.amount_clp)}`).join(" · ")}
        </div>
      ) : null}
      {nConfirmar ? (
      <div className="mt-5 flex flex-wrap items-center gap-2" aria-label="Lo más urgente">
        <h3 className="mr-1 text-[13px] font-bold text-ink">Lo más urgente</h3>
        {nConfirmar ? <button type="button" onClick={() => setFilter("confirmar")} className="min-h-9 rounded-md border border-line bg-canvas-raised px-3 text-[13px] font-semibold text-ink transition-colors hover:border-brand-600">Por confirmar ({nConfirmar})</button> : null}
        <ConfirmarTodas rows={live.filter(canConfirm)} confirm={confirmQuiet} />
      </div>
      ) : null}
      <section className="mt-5">
        {entregas.length ? <div className="mb-3"><Equation data={data} /></div> : null}
        <h3 className="mb-2 text-[15px] font-bold text-ink">Entregas <span className="text-[13px] font-normal text-ink-muted">lo que Sebastián puso</span></h3>
        <FinTable label="Entregas" cols={entregaCols} rows={entregas} rowKey={(t) => t.id} onOpen={(t) => setDetailId(t.id)} rowClass={rowClass} maxHeight="44vh"
          empty="Todavía no hay entregas. Cuando Sebastián ponga plata, regístrala aquí con su comprobante." />
      </section>
      <div className="mt-5 grid items-start gap-5">
        <div className="space-y-5">
          <section>
            <h3 className="mb-2 text-[15px] font-bold text-ink">Pagos a Sebastián <span className="text-[13px] font-normal text-ink-muted">lo que ya le volvió</span></h3>
            <FinTable label="Pagos a Sebastián" cols={pagoCols} rows={pagos} rowKey={(t) => t.id} onOpen={(t) => setDetailId(t.id)} rowClass={rowClass} maxHeight="30vh"
              empty="Todavía no hay pagos registrados. Cuando le transfieran a Sebastián, regístralo aquí con su comprobante." />
          </section>
          {tati.length ? (
            <section>
              <h3 className="mb-2 text-[15px] font-bold text-ink">Tatiana <span className="text-[13px] font-normal text-ink-muted">retiros y aportes</span></h3>
              <FinTable label="Tatiana" cols={tatiCols} rows={tati} rowKey={(t) => t.id} onOpen={(t) => setDetailId(t.id)} rowClass={rowClass} maxHeight="24vh" empty="" />
            </section>
          ) : null}
          {removedRows.length ? (
            <label className="flex items-center gap-2 text-[12px] text-ink-muted">
              <input type="checkbox" checked={showRemoved} onChange={(e) => setShowRemoved(e.target.checked)} /> Mostrar quitadas ({removedRows.length})
            </label>
          ) : null}
        </div>
        <aside className="space-y-3">
          <details className="rounded-lg border border-line bg-canvas-raised px-4 py-2.5">
            <summary className="cursor-pointer text-[14px] font-semibold text-ink">Ver el cálculo completo</summary>
            <div className="mt-3 space-y-3"><MiPlataDeuda data={data} navigate={navigate} />
          <TatianaStrip data={data} onFalta={() => { window.location.hash = "#/finanzas/gastos?ver=paga_falta"; }} /></div>
          </details>
          <details id="por-caso" className="rounded-lg border border-line bg-canvas-raised px-4 py-2.5">
            <summary className="cursor-pointer text-[14px] font-semibold text-ink">En qué se fue, por caso <span className="text-[13px] font-normal text-ink-muted">con IVA</span></summary>
            <div className="mt-3">
          <section>
                        <p className="mb-2 text-[12px] text-ink-muted">Solo las ventas con plata cobrada o compras pagadas con tus entregas. «De tus entregas» queda en «—» hasta que separes una entrega en esa compra.</p>
            <FinTable label="En qué se fue, por caso" cols={casoCols} rows={data.por_caso} rowKey={(c) => c.case_id} onOpen={(c) => navigate("fin-casos", c.case_id)} maxHeight="50vh"
              empty="Todavía no hay entregas repartidas en compras de un cliente." />
          </section>
            </div>
          </details>
        </aside>
      </div>

      <MiPlataResumen navigate={navigate} today={data.today} />
      {sheet ? <TransferSheet key={sheet.edit ?? `${sheet.mode}${sheet.partner ?? ""}`} mode={sheet.mode} initialPartner={sheet.partner} today={data.today} existing={sheetTransfer ?? undefined} busy={saving} error={sheetError} onClose={() => setSheet(null)} onSave={save} /> : null}
      {sepTransfer ? <SepararLoader transfer={sepTransfer} busy={saving} error={sheetError} onClose={() => setSepararId(null)} onSave={(lines) => void saveSplit(sepTransfer, lines)} /> : null}
      {detail && !sheet && !sepTransfer ? (
        <TransferDetail t={detail} desde={data.desde} pending={pending.has(detail.id)} canConfirm={canConfirm(detail)} onClose={() => setDetailId(null)}
          onConfirm={() => void confirm(detail)} onSeparar={() => { setSheetError(null); setSepararId(detail.id); }}
          onEdit={() => { setSheetError(null); setSheet({ mode: detail.direction === "in" ? "entrega" : "pago", edit: detail.id }); }}
          onRemove={() => setRemoving(detail)} onRestore={() => void restore(detail)}
          onAttach={(f) => attach(detail, f)} onRemoveDoc={(d) => setRemovingDoc({ t: detail, d })} onOpenDoc={(d) => { setDetailId(null); setViewer({ id: detail.id, docId: d.id }); }} />
      ) : null}
      {removing ? <ConfirmDialog title={`Quitar ${transferTitle(removing).toLowerCase()}`} lines={["La fila no se borra: queda con quién la quitó y por qué.", "Se puede restaurar después."]} requireReason reasonMax={500} reasonLabel="Motivo" confirmLabel="Quitar" onCancel={() => setRemoving(null)} onConfirm={(r) => void remove(removing, r)} /> : null}
      {viewerT ? <DocViewer title={transferTitle(viewerT)} docs={viewerT.documents} docId={viewer!.docId} busy={pending.has(viewerT.id)} onSelect={(docId) => setViewer({ id: viewerT.id, docId })} onClose={() => setViewer(null)}
        onAttach={viewerT.status === "quitada" ? undefined : (f) => attach(viewerT, f)} onRemove={(d) => setRemovingDoc({ t: viewerT, d })} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.t, removingDoc.d, r)} /> : null}
    </>
  );
}

export function MiPlataPage({ navigate }: { navigate: Navigate }) {
  const [state, reload, refreshing, patch] = useResource(fetchMiPlata);
  usePrefetch([fetchFinanceHoy]); // the «Pendientes de hoy» strip asks for it once the page has loaded: ask now
  const [all, setAll] = useState(false);
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="plata" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} onRestored={reload} /> : null}
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} cards /></div>} errorTitle="No se pudo cargar Mi plata">
        {(data) => <Body data={data} navigate={navigate} patch={patch} reload={reload} refreshing={refreshing} />}
      </ResourceGate>
    </div>
  );
}
