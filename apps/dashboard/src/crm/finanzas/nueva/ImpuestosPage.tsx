/** «Impuestos» · Finanzas desde cero: IVA month by month and the SII giros, from `GET /iva`. Read-only for now. */
import { useState } from "react";
import { DocCell } from "./DocCell";
import { DocViewer } from "./DocViewer";
import { attachDocument, docProblem, removeDocument } from "./docsApi";
import { fetchGastos, restoreDocument, type GastosData } from "./gastosApi";
import type { FinDocument } from "./plataApi";
import { useWrites } from "./useWrites";
import type { CrmSection } from "../../crmRoute";
import { Badge, ConfirmDialog, fmtDate, ResourceGate, Skeleton, toast } from "../../ui";
import { usePrefetch, useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceIva, type IvaData, type IvaGiro, type IvaMonth } from "../financeApi";
import { F29Sheet } from "./F29Sheet";
import { FinTable, type Col } from "./FinTable";
import { RevisionContador } from "./RevisionContador";
import { dueText, hasMovement, periodText, resultOf } from "./impuestosCalc";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { clp } from "./plataCalc";
import { RegistroPanel } from "./RegistroPanel";

type Navigate = (section: CrmSection, id?: string | null) => void;

function Body({ data, navigate, reload }: { data: IvaData; navigate: Navigate; reload: () => void }) {
  const [f29, setF29] = useState<IvaMonth | null>(null);
  // The files of a giro live on its row in Gastos (refs.tax_giro_id); Impuestos reads them from there.
  const [gastos, reloadG, , patchG] = useResource(fetchGastos);
  const rowsG = gastos.kind === "ready" ? gastos.data.rows : [];
  const { run, pending } = useWrites<GastosData>(gastos.kind === "ready" ? gastos.data : undefined, patchG, reloadG);
  const [viewer, setViewer] = useState<{ giro: string; docId: string } | null>(null);
  const [removingDoc, setRemovingDoc] = useState<{ giro: string; d: FinDocument } | null>(null);
  const docsOf = (giro: string): FinDocument[] => rowsG.find((r) => r.refs.tax_giro_id === giro)?.documents ?? [];
  const setDocs = (giro: string, f: (d: FinDocument[]) => FinDocument[]) => (g: GastosData): GastosData => ({ ...g, rows: g.rows.map((r) => (r.refs.tax_giro_id === giro ? { ...r, documents: f(r.documents) } : r)) });
  const attach = (giro: string, file: File) => {
    const problem = docProblem(file);
    if (problem) { toast(problem, "bad"); return; }
    const temp: FinDocument = { id: `tmp-${Date.now()}`, kind: "comprobante", filename: file.name, content_type: file.type, byte_size: file.size, attached_at: new Date().toISOString(), attached_by: "" };
    void run(giro, setDocs(giro, (d) => [...d, temp]), () => attachDocument("tax_giro", giro, file, "comprobante"), "Archivo adjuntado.");
  };
  const dropDoc = (giro: string, d: FinDocument, reason: string) => {
    setRemovingDoc(null);
    void run(giro, setDocs(giro, (x) => x.filter((y) => y.id !== d.id)), () => removeDocument(d.id, reason), "Archivo quitado.", { undo: { label: "Deshacer", run: () => void run(giro, (g) => g, () => restoreDocument(d.id), "Archivo devuelto.") } });
  };
  const months = data.months.filter(hasMovement).slice().reverse();
  const giros = data.giros.slice().sort((a, b) => a.due_on.localeCompare(b.due_on));
  const overdue = giros.filter((g) => g.overdue);
  const monthCols: Col<IvaMonth>[] = [
    { key: "mes", label: "Mes", cell: (m) => periodText(m.period) },
    { key: "deb", label: "IVA de ventas", align: "right", cell: (m) => clp(m.vat_debit) },
    { key: "cred", label: "− IVA de compras", align: "right", cell: (m) => clp(m.vat_credit) },
    { key: "prev", label: "− Crédito anterior", align: "right", cell: (m) => clp(m.carried_credit) },
    { key: "res", label: "= Resultado", align: "right", cell: (m) => { const r = resultOf(m); return r.tone === "none" ? <span className="text-ink-faint">{r.text}</span> : <Badge tone={r.tone}>{r.text} {clp(m.to_pay > 0 ? m.to_pay : m.leftover_credit)}</Badge>; } },
    { key: "src", label: "Origen", cell: (m) => <span className="text-ink-muted">{m.recorded ? `F29 ${m.recorded.source === "f29" ? "presentado" : "anotado"}` : "estimado"}</span> },
    { key: "vence", label: "Vence", cell: (m) => <span className="tabular-nums">{fmtDate(m.due_on)}</span> },
    { key: "giro", label: "Cobro del SII", cell: (m) => { const g = giros.find((x) => x.period === m.period); return g ? <button type="button" onClick={(e) => { e.stopPropagation(); navigate("fin-gastos", g.id); }} className="text-left font-medium text-accent underline underline-offset-2">folio {g.folio} · {g.overdue ? "vencido" : "por pagar"}</button> : <span className="text-ink-faint">sin cobro</span>; } },
  ];
  const giroCols: Col<IvaGiro>[] = [
    { key: "folio", label: "Folio", cell: (g) => <span className="tabular-nums">{g.folio}</span>, total: `Total (${giros.length})` },
    { key: "mes", label: "Mes del IVA", cell: (g) => periodText(g.period) },
    { key: "monto", label: "Monto", align: "right", cell: (g) => clp(g.balance), total: clp(giros.reduce((a, g) => a + g.balance, 0)) },
    { key: "vence", label: "Vence", cell: (g) => fmtDate(g.due_on) },
    { key: "estado", label: "Estado", cell: (g) => <Badge tone={g.overdue ? "bad" : "warn"}>{dueText(g.due_on, data.today)}</Badge> },
    { key: "doc", label: "Comprobante", cell: (g) => <DocCell docs={docsOf(g.id)} onOpen={(d) => setViewer({ giro: g.id, docId: d.id })} onAttach={(f) => attach(g.id, f)} disabled={pending.has(g.id)} /> },
  ];
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Impuestos</h2>
        <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${overdue.length ? "border-bad/40 bg-bad-bg text-bad" : "border-line text-ink-muted"}`}>{overdue.length} cobros vencidos</span>
        <span className="flex-1" />
        <p className="text-[12px] text-ink-muted">Los meses y los cobros vienen del SII. Toca un cobro para anotar quién lo pagó y cuándo.</p>
      </div>
      <section aria-label="Cobros del SII vencidos" className="mt-3 rounded-lg border border-line bg-canvas-raised px-5 py-3">
        <p className="text-[12px] text-ink-muted">Cobros del SII vencidos</p>
        <p className="text-[22px] font-bold tabular-nums leading-tight text-bad">{clp(overdue.reduce((a, g) => a + g.balance, 0))}</p>
        <p className="text-[11px] text-ink-faint">{overdue.length} cobros, con IVA</p>
      </section>
      <h3 className="mt-5 mb-2 text-[15px] font-bold text-ink">IVA por mes <span className="text-[12px] font-normal text-ink-muted">toca un mes para anotar su F29; si un mes queda a favor, ese crédito se descuenta el mes siguiente; un F29 presentado manda sobre el cálculo</span></h3>
      <FinTable label="IVA por mes" cols={monthCols} rows={months} rowKey={(m) => m.period} onOpen={(m) => setF29(m)} maxHeight="40vh" empty="Todavía no hay meses con IVA." />
      {f29 ? <F29Sheet month={f29} today={data.today} onClose={() => setF29(null)} onSaved={reload} /> : null}
      <h3 className="mt-5 mb-2 text-[15px] font-bold text-ink">Todos los cobros del SII <span className="text-[12px] font-normal text-ink-muted">pagados y por pagar</span></h3>
      <FinTable label="Cobros del SII" cols={giroCols} rows={giros} rowKey={(g) => String(g.folio)} onOpen={(g) => navigate("fin-gastos", g.id)} maxHeight="40vh" rowClass={(g) => (g.overdue ? "bg-bad-bg/40" : "")} empty="No hay cobros del SII." />
      <RevisionContador navigate={navigate} />
      {viewer ? <DocViewer title={`Cobro del SII ${data.giros.find((g) => g.id === viewer.giro)?.folio ?? ""}`} docs={docsOf(viewer.giro)} docId={viewer.docId} busy={pending.has(viewer.giro)} onSelect={(docId) => setViewer({ giro: viewer.giro, docId })} onClose={() => setViewer(null)}
        onAttach={(f) => attach(viewer.giro, f)} onRemove={(d) => setRemovingDoc({ giro: viewer.giro, d })} /> : null}
      {removingDoc ? <ConfirmDialog title="Quitar archivo" lines={[removingDoc.d.filename, "Queda en el Registro con quién lo quitó y por qué."]} requireReason reasonMax={500} confirmLabel="Quitar" onCancel={() => setRemovingDoc(null)} onConfirm={(r) => dropDoc(removingDoc.giro, removingDoc.d, r)} /> : null}
    </>
  );
}

export function ImpuestosPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceIva);
  usePrefetch([fetchFinanceHoy, fetchGastos]); // «Revisión del contador» and the giro files ask once this page has loaded: ask now
  const [all, setAll] = useState(false);
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="impuestos" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} /> : null}
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} /></div>} errorTitle="No se pudo cargar Impuestos">{(d) => <Body data={d} navigate={navigate} reload={reload} />}</ResourceGate>
    </div>
  );
}
