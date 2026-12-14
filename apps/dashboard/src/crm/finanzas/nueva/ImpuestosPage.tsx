/** «Impuestos» · Finanzas desde cero: IVA month by month and the SII giros, from `GET /iva`. Read-only for now. */
import { useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { Badge, fmtDate, ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceIva, type IvaData, type IvaGiro, type IvaMonth } from "../financeApi";
import { FinTable, type Col } from "./FinTable";
import { dueText, hasMovement, periodText, resultOf } from "./impuestosCalc";
import { NuevaHeader } from "./NuevaHeader";
import { clp } from "./plataCalc";
import { RegistroPanel } from "./RegistroPanel";

type Navigate = (section: CrmSection, id?: string | null) => void;

function Body({ data }: { data: IvaData }) {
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
  ];
  const giroCols: Col<IvaGiro>[] = [
    { key: "folio", label: "Folio", cell: (g) => <span className="tabular-nums">{g.folio}</span>, total: `Total (${giros.length})` },
    { key: "mes", label: "Mes del IVA", cell: (g) => periodText(g.period) },
    { key: "monto", label: "Monto", align: "right", cell: (g) => clp(g.balance), total: clp(giros.reduce((a, g) => a + g.balance, 0)) },
    { key: "vence", label: "Vence", cell: (g) => fmtDate(g.due_on) },
    { key: "estado", label: "Estado", cell: (g) => <Badge tone={g.overdue ? "bad" : "warn"}>{dueText(g.due_on, data.today)}</Badge> },
  ];
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Impuestos</h2>
        <span className={`rounded-full border px-2.5 py-0.5 text-[12px] font-semibold ${overdue.length ? "border-bad/40 bg-bad-bg text-bad" : "border-line text-ink-muted"}`}>{overdue.length} cobros vencidos</span>
        <span className="flex-1" />
        <p className="text-[12px] text-ink-muted">Para agregar un mes o un cobro, usa «Vista anterior».</p>
      </div>
      <section aria-label="Cobros del SII vencidos" className="mt-3 rounded-lg border border-line bg-canvas-raised px-5 py-3">
        <p className="text-[12px] text-ink-muted">Cobros del SII vencidos</p>
        <p className="text-[22px] font-bold tabular-nums leading-tight text-bad">{clp(overdue.reduce((a, g) => a + g.balance, 0))}</p>
        <p className="text-[11px] text-ink-faint">{overdue.length} cobros, con IVA</p>
      </section>
      <h3 className="mt-5 mb-2 text-[15px] font-bold text-ink">IVA por mes <span className="text-[12px] font-normal text-ink-muted">el crédito de un mes no se suma al siguiente</span></h3>
      <FinTable label="IVA por mes" cols={monthCols} rows={months} rowKey={(m) => m.period} maxHeight="40vh" empty="Todavía no hay meses con IVA." />
      <h3 className="mt-5 mb-2 text-[15px] font-bold text-ink">Todos los cobros del SII <span className="text-[12px] font-normal text-ink-muted">pagados y por pagar</span></h3>
      <FinTable label="Cobros del SII" cols={giroCols} rows={giros} rowKey={(g) => String(g.folio)} maxHeight="40vh" rowClass={(g) => (g.overdue ? "bg-bad-bg/40" : "")} empty="No hay cobros del SII." />
    </>
  );
}

export function ImpuestosPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceIva);
  const [all, setAll] = useState(false);
  return (
    <div className="pb-10">
      <NuevaHeader active="impuestos" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} /> : null}
      <ResourceGate state={state} reload={reload} skeleton={<div className="mt-6"><Skeleton rows={6} /></div>} errorTitle="No se pudo cargar Impuestos">{(d) => <Body data={d} />}</ResourceGate>
    </div>
  );
}
