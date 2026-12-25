/** «Deuda con Tesorería»: the next instalment, each payment agreement as paid / late / left, and the giro with no agreement. */
import { Badge, fmtDate, Panel } from "../../../ui";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { daysBetween, periodText } from "../../nueva/impuestosCalc";
import type { PanelSnapshot } from "../snapshot/types";
import { mdiff } from "./mesesView";
import type { Convenio, Giro } from "./tipos";

/** Instalments paid, late and left of one agreement. */
export function cuotasDe(c: Convenio): { pagadas: number; atrasadas: number; faltan: number } {
  return { pagadas: Math.max(0, c.proxima_n - 1 - c.impagas), atrasadas: c.impagas, faltan: mdiff(c.proxima.slice(0, 7), c.ultima.slice(0, 7)) + 1 };
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** The bar says it in words too (`role="img"` + label, and the legend under it). */
export function BarraConvenio({ c }: { c: Convenio }) {
  const d = cuotasDe(c);
  const texto = `${plural(d.pagadas, "cuota pagada", "cuotas pagadas")}, ${plural(d.atrasadas, "atrasada", "atrasadas")}, ${d.faltan} por pagar`;
  return (
    <div className="space-y-1 rounded-lg border border-line px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]"><b className="text-ink">Convenio {c.resolucion}</b><span className="tabular-nums text-ink-muted"><Monto clp={c.cuota} base="con_iva" /> al mes{c.con_condonacion ? " · con condonación" : ""}</span></div>
      <div role="img" aria-label={texto} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-canvas-sunken">
        {d.pagadas ? <span className="bg-ink" style={{ flexGrow: d.pagadas }} /> : null}
        {d.atrasadas ? <span className="bg-bad" style={{ flexGrow: d.atrasadas }} /> : null}
        <span className="bg-line-strong" style={{ flexGrow: d.faltan }} />
      </div>
      <p className="text-[12px] text-ink-muted">
        {plural(d.pagadas, "pagada", "pagadas")} · <span className={d.atrasadas ? "font-semibold text-bad" : ""}>{plural(d.atrasadas, "atrasada", "atrasadas")}{c.impaga_detalle ? ` (${c.impaga_detalle})` : ""}</span> · {d.faltan} por pagar, la última el {fmtDate(c.ultima)}
      </p>
    </div>
  );
}

export function Tesoreria({ S }: { S: PanelSnapshot }) {
  const I = S.impuestos, d = I.deuda_tgr, sin = I.giro_sin_convenio, hoy = S.calendario.hoy, giros = I.giros as Giro[];
  const atrasadas = I.convenios.reduce((a, c) => a + c.cuota * c.impagas, 0), proxima = I.convenios.map((c) => c.proxima).sort()[0];
  const conConvenio = giros.filter((g) => g.folio !== sin?.folio);
  const giroSin = sin ? giros.find((g) => g.folio === sin.folio) : undefined;
  return (
    <Panel title="Deuda con Tesorería" note="convenios de pago de los giros de IVA" bodyClassName="space-y-2.5 p-3">
      {d && proxima ? (
        <div className="space-y-2">
          <div className="flex flex-wrap items-end gap-x-6 gap-y-1">
            <div><p className="text-[12px] text-ink-muted">Cuotas de Tesorería del {fmtDate(proxima)}</p><p className="text-[22px] font-bold tabular-nums text-ink"><Monto clp={d.cuotas_a_pagar_31_dic} base="con_iva" /></p></div>
            <p className="min-w-[14rem] flex-1 text-[13px] text-ink-muted">La cuota del mes (<Monto clp={d.cuota_mensual} base="con_iva" /> entre {I.convenios.length} convenios) más <Monto clp={atrasadas} base="con_iva" /> de cuotas atrasadas.</p>
          </div>
          <dl className="divide-y divide-line text-[13px]">
            <div className="flex justify-between gap-3 py-1"><dt className="text-ink-muted">Deuda total con recargos (Tesorería) <EstReal /></dt><dd className="tabular-nums"><Monto clp={d.total_con_recargos} base="con_iva" /></dd></div>
            <div className="flex justify-between gap-3 py-1"><dt className="text-ink-muted">del cual: impuesto neto · reajuste · interés · multa</dt><dd className="tabular-nums"><Monto clp={d.neta} /> · <Monto clp={d.reajuste} /> · <Monto clp={d.interes} /> · <Monto clp={d.multa} /></dd></div>
          </dl>
          <Fuente>{d.fuente}. La deuda crece cada día mientras no se paga.</Fuente>
        </div>
      ) : <p className="text-[13px] text-ink-muted">Todavía no hay un resumen de la deuda con Tesorería.</p>}
      {conConvenio.map((g) => {
        const cs = I.convenios.filter((c) => c.giro === g.folio);
        return (
          <section key={g.folio} aria-label={`Giro de IVA de ${periodText(g.periodo)}`} className="space-y-1.5">
            <h3 className="text-[13px] font-semibold text-ink">Giro de IVA de {periodText(g.periodo)}</h3>
            <p className="text-[12px] text-ink-muted">N.º {g.folio} · venció el {fmtDate(g.vence)} · saldo en el SII <Monto clp={g.saldo_sii} base="con_iva" />{g.total_con_recargos_tgr !== null ? <> · con recargos, tras los pies de los convenios, <Monto clp={g.total_con_recargos_tgr} base="con_iva" />{g.total_fuente ? ` (${g.total_fuente})` : ""}</> : null}</p>
            {cs.length ? cs.map((c) => <BarraConvenio key={c.resolucion} c={c} />) : <Badge tone="warn">sin convenio</Badge>}
          </section>
        );
      })}
      {sin ? (
        <section aria-label="Giro sin convenio" className="space-y-0.5 rounded-lg border border-bad/40 bg-bad-bg px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[13px] font-semibold text-ink">Giro sin convenio{giroSin ? `: IVA de ${periodText(giroSin.periodo)}` : ""}</h3><Badge tone="bad">vencido</Badge></div>
          <p className="text-[13px] text-ink">N.º {sin.folio}: <b className="tabular-nums"><Monto clp={sin.total_tgr} base="con_iva" /></b> con recargos (<Monto clp={sin.saldo_sii} base="con_iva" /> en el SII). Vencido desde el {fmtDate(sin.vencido_desde)}, hace {daysBetween(sin.vencido_desde, hoy)} días, y no tiene convenio de pago.</p>
          <Fuente>{sin.fuente}</Fuente>
        </section>
      ) : null}
    </Panel>
  );
}

const EstReal = () => <Badge tone="good">real</Badge>;
