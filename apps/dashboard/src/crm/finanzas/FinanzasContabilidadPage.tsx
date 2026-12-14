/**
 * «Contabilidad» — Finanzas fifth tab. First section: «IVA del mes».
 *
 * She pays the SII each month the IVA she charged (ventas) less the IVA she paid (compras, every document of
 * the SII purchase register) less the remanente of earlier months, by the F29 form. The numbers come from the
 * API (`finance/iva.py`); «Registrar F29» records what the F29 itself said (PPM, total, the payment).
 */
import { useRef, useState } from "react";
import { keyAfterFailure, newCaseCommandKey } from "../caseCommands";
import { crmHash, type CrmSection } from "../crmRoute";
import { formatMoney } from "../money";
import { Badge, Button, Drawer, FormField, ResourceGate, fmtDate, toast } from "../ui";
import { useResource } from "../useResource";
import {
  STALE_FINANCE_TEXT,
  financeRefusal,
  fetchFinanceIva,
  fetchFinanceReparto,
  fetchFinanceVentas,
  isStaleFinanceEdit,
  recordTaxPeriod,
  type IvaGiro,
  type IvaMonth,
} from "./financeApi";
import { FinanzasHeader } from "./FinanzasTabs";
import { ImportacionesSection } from "./FinanzasImportaciones";
import { dueLabel, ivaHeadline, monthName } from "./ivaHeadline";
import { repartoHeadline } from "./repartoHeadline";
import { costKindLabel, cobroLabel } from "./ventaFicha";
import { wonAmountLine } from "./WonAmount";

type Navigate = (section: CrmSection, id?: string | null) => void;

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const signed = (n: number) => `${n < 0 ? "−" : ""}${clp(Math.abs(n))}`;
const STATUS: Record<IvaMonth["status"], string> = { pagado: "Pagado", por_pagar: "Por pagar", vencido: "Vencido", a_favor: "A favor" };
const STATUS_TONE: Record<IvaMonth["status"], string> = { pagado: "text-ok", por_pagar: "text-ink", vencido: "text-bad", a_favor: "text-ink-muted" };
const INPUT = "h-10 w-full rounded-lg border border-line-strong bg-raised px-3 text-sm text-ink focus:border-accent focus:outline-none";

interface F29Form { period: string; ppm_rate: string; ppm_amount: string; f29_total: string; paid_on: string; paid_amount: string; notes: string }

const text = (n: number | null | undefined) => (n == null ? "" : String(n));

function formFor(month: IvaMonth): F29Form {
  const r = month.recorded;
  return {
    period: month.period,
    ppm_rate: r?.ppm_rate == null ? "" : String(Math.round(r.ppm_rate * 100000) / 1000),
    ppm_amount: text(r?.ppm_amount), f29_total: text(r?.f29_total), paid_on: r?.paid_on ?? "",
    paid_amount: text(r?.paid_amount), notes: r?.notes ?? "",
  };
}

// type="number" inputs give a canonical decimal ("1000.00"), never thousands separators.
const whole = (v: string) => (v.trim() === "" ? undefined : Math.round(Number(v)));

function RegistrarF29({ months, initial, onDone }: { months: IvaMonth[]; initial: IvaMonth; onDone: () => void }) {
  const [form, setForm] = useState<F29Form>(formFor(initial));
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newCaseCommandKey());
  const set = (k: keyof F29Form) => (e: React.ChangeEvent<HTMLInputElement>) => setForm((f) => ({ ...f, [k]: e.target.value }));
  const month = months.find((m) => m.period === form.period) ?? initial;
  const pickPeriod = (period: string) => setForm(formFor(months.find((m) => m.period === period) ?? initial));

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const paidOn = form.paid_on || undefined;
    const paidAmount = whole(form.paid_amount);
    if ((paidOn === undefined) !== (paidAmount === undefined)) {
      setError("Indica el día y el monto pagado, o ninguno de los dos.");
      return;
    }
    const rate = form.ppm_rate.trim() === "" ? undefined : Number(form.ppm_rate.replace(",", ".")) / 100;
    if (rate !== undefined && !Number.isFinite(rate)) {
      setError("La tasa PPM debe ser un número, por ejemplo 0,25.");
      return;
    }
    setBusy(true);
    setError(null);
    try {
      await recordTaxPeriod({
        period: form.period,
        ...(month.recorded ? { expected_version: month.recorded.version } : {}),
        ppm_rate: rate, ppm_amount: whole(form.ppm_amount), f29_total: whole(form.f29_total),
        paid_on: paidOn, paid_amount: paidAmount, tax_notes: form.notes.trim() || undefined,
      }, keyRef.current);
      keyRef.current = newCaseCommandKey();
      toast("F29 registrado");
      onDone();
    } catch (err) {
      keyRef.current = keyAfterFailure(err, keyRef.current);
      if (isStaleFinanceEdit(err)) {
        toast(STALE_FINANCE_TEXT, "bad");
        onDone();
        return;
      }
      setError(financeRefusal(err)?.message ?? (err instanceof Error ? err.message : "Error al guardar"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4 p-4">
      <FormField label="Período" htmlFor="f29-period" hint={`Se paga antes del ${dueLabel(month.due_on)}. Estimado: ${clp(month.to_pay)} de IVA.`}>
        <select id="f29-period" className={INPUT} value={form.period} disabled={busy} onChange={(e) => pickPeriod(e.target.value)}>
          {months.map((m) => <option key={m.period} value={m.period}>{monthName(m.period)} {m.period.slice(0, 4)}</option>)}
        </select>
      </FormField>
      <FormField label="PPM (%)" htmlFor="f29-ppm-rate" hint="La tasa del PPM, por ejemplo 0,25">
        <input id="f29-ppm-rate" className={INPUT} inputMode="decimal" value={form.ppm_rate} onChange={set("ppm_rate")} disabled={busy} />
      </FormField>
      <FormField label="PPM (monto, CLP)" htmlFor="f29-ppm">
        <input id="f29-ppm" className={INPUT} type="number" min="0" step="1" value={form.ppm_amount} onChange={set("ppm_amount")} disabled={busy} />
      </FormField>
      <FormField label="Total F29 (CLP)" htmlFor="f29-total" hint="El total que dice el formulario del SII; lo vuelve el valor oficial del mes.">
        <input id="f29-total" className={INPUT} type="number" min="0" step="1" value={form.f29_total} onChange={set("f29_total")} disabled={busy} />
      </FormField>
      <FormField label="Pagado el" htmlFor="f29-paid-on">
        <input id="f29-paid-on" className={INPUT} type="date" value={form.paid_on} onChange={set("paid_on")} disabled={busy} />
      </FormField>
      <FormField label="Monto pagado (CLP)" htmlFor="f29-paid">
        <input id="f29-paid" className={INPUT} type="number" min="0" step="1" value={form.paid_amount} onChange={set("paid_amount")} disabled={busy} />
      </FormField>
      <FormField label="Notas" htmlFor="f29-notes">
        <input id="f29-notes" className={INPUT} value={form.notes} onChange={set("notes")} disabled={busy} placeholder="Opcional" />
      </FormField>
      {error && <p className="text-sm text-bad">{error}</p>}
      <div><Button type="submit" variant="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar F29"}</Button></div>
    </form>
  );
}

function IvaDelMes({ months, giros, today, reload }: { months: IvaMonth[]; giros: IvaGiro[]; today: string; reload: () => void }) {
  const [editing, setEditing] = useState<IvaMonth | null>(null);
  const headline = ivaHeadline(months, today, clp);
  const currentPeriod = today.slice(0, 7);
  const open = (m?: IvaMonth) => setEditing(m ?? months.find((x) => x.period === currentPeriod) ?? months[months.length - 1] ?? null);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 pb-4 pt-3.5" aria-labelledby="iva-del-mes">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="iva-del-mes" className="text-[15px] font-bold">IVA del mes</h2>
        <Button type="button" variant="secondary" onClick={() => open()}>Registrar F29</Button>
      </div>
      <p className="text-[18px] font-semibold tracking-tight" data-testid="iva-headline">{headline.current}</p>
      {headline.pending.map((p) => (
        <p key={p.period} className={`text-[13px] font-semibold ${p.overdue ? "text-bad" : "text-ink"}`}>{p.text}</p>
      ))}
      <p className="text-[13px] text-ink-muted">
        El IVA no es ganancia: se cobra al cliente y se paga al SII. Ganancia = neto de venta − neto de compra.
      </p>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-[13px]">
          <thead>
            <tr className="text-left text-xs text-ink-muted">
              <th className="py-1.5 pr-3 font-semibold">Mes</th>
              <th className="px-2 text-right font-semibold">IVA ventas</th>
              <th className="px-2 text-right font-semibold">IVA compras</th>
              <th className="px-2 text-right font-semibold">Diferencia</th>
              <th className="px-2 text-right font-semibold">Remanente</th>
              <th className="px-2 text-right font-semibold">A pagar</th>
              <th className="px-2 font-semibold">Vence el</th>
              <th className="px-2 font-semibold">Estado</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {months.map((m) => (
              <tr key={m.period} className={`border-t border-line ${m.period === currentPeriod ? "bg-sunken font-semibold" : ""}`} aria-current={m.period === currentPeriod ? "date" : undefined}>
                <td className="py-2 pr-3 capitalize">{monthName(m.period)}</td>
                <td className="px-2 text-right">{clp(m.vat_debit)}</td>
                <td className="px-2 text-right">{clp(m.vat_credit)}</td>
                <td className="px-2 text-right">{signed(m.difference)}</td>
                <td className="px-2 text-right">{clp(m.carried_credit)}</td>
                <td className="px-2 text-right">
                  {clp(m.to_pay)}
                  {m.official?.f29_total != null ? <span className="block text-xs font-normal text-ink-muted">F29: {clp(m.official.f29_total)}</span> : null}
                </td>
                <td className="px-2">{fmtDate(m.due_on)}</td>
                <td className={`px-2 ${STATUS_TONE[m.status]}`}>{STATUS[m.status]}</td>
                <td className="text-right">
                  <Button type="button" variant="quiet" aria-label={`Registrar F29 de ${monthName(m.period)}`} onClick={() => open(m)}>
                    {m.recorded ? "Editar" : "Registrar"}
                  </Button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {giros.length > 0 ? (
        <div className="flex flex-col gap-1.5" data-testid="giros-vigentes">
          <h3 className="text-[13px] font-bold">Giros vigentes</h3>
          <div className="overflow-x-auto">
            <table className="w-full min-w-[420px] text-[13px]">
              <caption className="sr-only">Giros vigentes del SII</caption>
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="py-1.5 pr-3 font-semibold">Folio</th>
                  <th className="px-2 font-semibold">Período</th>
                  <th className="px-2 text-right font-semibold">Saldo</th>
                  <th className="px-2 font-semibold">Vence el</th>
                </tr>
              </thead>
              <tbody>
                {giros.map((g) => (
                  <tr key={g.folio} className="border-t border-line">
                    <td className="py-2 pr-3">{g.folio}</td>
                    <td className="px-2 capitalize">{monthName(g.period)}</td>
                    <td className="px-2 text-right">{clp(g.balance)}</td>
                    <td className={`px-2 ${g.overdue ? "font-semibold text-bad" : ""}`}>{fmtDate(g.due_on)}{g.overdue ? " · vencido" : ""}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      ) : null}
      <p className="text-xs text-ink-faint">
        Estimado con las facturas emitidas y el Registro de Compras del SII subido en Gastos. El remanente (IVA a favor) se arrastra de mes en mes.
      </p>
      <Drawer open={editing !== null} onClose={() => setEditing(null)} title="Registrar F29" subtitle="IVA del mes">
        {editing && <RegistrarF29 months={months} initial={editing} onDone={() => { setEditing(null); reload(); }} />}
      </Drawer>
    </section>
  );
}

function RepartoDelMes({ today, navigate }: { today: string; navigate: Navigate }) {
  const [month, setMonth] = useState(today.slice(0, 7));
  const [state, reload] = useResource(() => fetchFinanceReparto(month), [month]);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 pb-4 pt-3.5" aria-labelledby="reparto-mes">
      <div className="flex flex-wrap items-baseline justify-between gap-3">
        <h2 id="reparto-mes" className="text-[15px] font-bold">Reparto del mes</h2>
        <input type="month" aria-label="Mes del reparto" className="h-9 rounded-lg border border-line-strong bg-raised px-2 text-sm"
          value={month} max={today.slice(0, 7)} onChange={(e) => e.target.value && setMonth(e.target.value)} />
      </div>
      <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el reparto">
        {(r) => (
          <>
            <p className="text-[18px] font-semibold tracking-tight" data-testid="reparto-headline">{repartoHeadline(r, clp)}</p>
            <div className="grid max-w-md grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-[13px]">
              <span>Entró (cobrado)</span><strong>{clp(r.entro)}</strong>
              <span className="text-ink-muted">IVA de esas ventas (al SII)</span><span className="text-ink-muted">{clp(r.iva)}</span>
              <span>Capital que vuelve a Sebastián</span><span>{clp(r.capital)}</span>
              <span>Reserva de renta</span><span>{clp(r.reserva)}</span>
              <span>Ganancia de lo cobrado</span><span>{signed(r.ganancia)}</span>
              <span>− Gastos del mes</span><span>{clp(r.gastos)}</span>
              <span className="border-t border-line-strong pt-1 font-semibold">= A repartir</span>
              <strong className="border-t border-line-strong pt-1">{signed(r.a_repartir)}</strong>
              <span>Sebastián: capital + {Math.round(r.split_pct * 100)} %</span><span>{clp(r.sebastian.total)}</span>
              <span>Tatiana: {Math.round((1 - r.split_pct) * 100)} %{r.tatiana.reembolso > 0 ? ` + reembolso ${clp(r.tatiana.reembolso)}` : ""}</span><span>{clp(r.tatiana.total)}</span>
            </div>
            {r.ventas.length > 0 && (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-[13px]">
                  <thead><tr className="text-left text-xs text-ink-muted">
                    <th className="py-1.5 pr-3 font-semibold">Venta</th>
                    <th className="px-2 text-right font-semibold">Entró</th>
                    <th className="px-2 text-right font-semibold">Ganancia</th>
                    <th />
                  </tr></thead>
                  <tbody>
                    {r.ventas.map((v) => (
                      <tr key={v.case_id} className="border-t border-line">
                        <td className="py-2 pr-3">
                          <a href={crmHash("fin-venta", v.case_id)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-venta", v.case_id); }} className="font-semibold text-accent hover:underline">
                            {v.org_name ?? "Sin institución"}
                          </a>
                          <span className="block text-xs text-ink-muted">{v.title}</span>
                        </td>
                        <td className="px-2 text-right">{clp(v.entro)}</td>
                        <td className="px-2 text-right font-semibold">{signed(v.ganancia)}</td>
                        <td>{v.cost_kind !== "real" && <Badge tone="warn">{costKindLabel(v.cost_kind)}</Badge>}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {r.sin_ficha.length > 0 && (
              <ul className="text-[13px] text-ink-muted">
                {r.sin_ficha.map((s, i) => <li key={i}>Sin ficha: factura {s.folio}, {clp(s.amount)} — {s.reason}</li>)}
              </ul>
            )}
            {r.warnings.map((w) => <p key={w} className="text-[13px] font-semibold text-bad">{w}</p>)}
            <p className="text-xs text-ink-faint">
              Solo cuenta lo cobrado en el mes. Cada pago reparte su parte de la venta; los gastos del mes (el arriendo según la regla de socios) se descuentan antes de dividir, y lo que Tatiana o Sebastián pagaron de su bolsillo se les devuelve.
            </p>
          </>
        )}
      </ResourceGate>
    </section>
  );
}

function Ventas({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceVentas);
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 pb-4 pt-3.5" aria-labelledby="ventas-90">
      <h2 id="ventas-90" className="text-[15px] font-bold">Ventas</h2>
      <p className="text-[13px] text-ink-muted">Cada venta ganada en los últimos 90 días: cuánto deja de verdad y cómo se reparte.</p>
      <ResourceGate state={state} reload={reload} errorTitle="No se pudieron cargar las ventas">
        {(data) => data.items.length === 0 ? <p className="text-[13px] text-ink-muted">No hay ventas ganadas en los últimos 90 días.</p> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[760px] text-[13px]">
              <thead>
                <tr className="text-left text-xs text-ink-muted">
                  <th className="py-1.5 pr-3 font-semibold">Venta</th>
                  <th className="px-2 text-right font-semibold">Total</th>
                  <th className="px-2 text-right font-semibold">Ganancia real</th>
                  <th className="px-2 text-right font-semibold">Sebastián</th>
                  <th className="px-2 text-right font-semibold">Tatiana</th>
                  <th className="px-2 font-semibold">Cobro</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.items.map((f) => (
                  <tr key={f.case_id} className="border-t border-line">
                    <td className="py-2 pr-3">
                      <a href={crmHash("fin-venta", f.case_id)} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); navigate("fin-venta", f.case_id); }} className="font-semibold text-accent hover:underline">
                        {f.org_name ?? "Sin institución"}
                      </a>
                      <span className="block text-xs text-ink-muted">{f.title} · {fmtDate(f.closed_on)}</span>
                      {f.won_amount?.oc_net != null && f.won_amount.oc_net !== f.won_amount.quoted_net && <span className="block text-xs text-ink-muted">{wonAmountLine(f.won_amount)}</span>}
                    </td>
                    <td className="px-2 text-right">{f.sale ? clp(f.sale.total) : "—"}</td>
                    <td className="px-2 text-right font-semibold">{f.ganancia_real === null ? "—" : signed(f.ganancia_real)}</td>
                    <td className="px-2 text-right">{f.sebastian ? clp(f.sebastian.total) : "—"}</td>
                    <td className="px-2 text-right">{f.tatiana ? signed(f.tatiana.mitad) : "—"}</td>
                    <td className="px-2">{cobroLabel(f, clp)}</td>
                    <td>{f.cost.kind !== "real" && <Badge tone="warn">{costKindLabel(f.cost.kind)}</Badge>}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ResourceGate>
    </section>
  );
}

export function FinanzasContabilidadPage({ navigate }: { navigate: Navigate }) {
  const [state, reload] = useResource(fetchFinanceIva);
  return (
    <div className="flex flex-col gap-3.5 pb-10">
      <FinanzasHeader active="fin-impuestos" navigate={navigate} />
      <ResourceGate state={state} reload={reload} errorTitle="No se pudo cargar el IVA">
        {(data) => (
          <>
            <RepartoDelMes today={data.today} navigate={navigate} />
            <IvaDelMes months={data.months} giros={data.giros} today={data.today} reload={reload} />
          </>
        )}
      </ResourceGate>
      <Ventas navigate={navigate} />
      <ImportacionesSection />
    </div>
  );
}
