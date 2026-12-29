/**
 * The sales table of one group (open / finished), on the dashboard's `FinTable`: one row per sale, a totals row, columns that
 * fold into the cells next to them as the room shrinks (tier 1 all columns, tier 2 «Ya ganado» goes under «Total de cada uno»,
 * tier 3 «Cobrado» and «Qué falta» go under the sale). A sale with a missing cost shows «≈» figures and a «falta un costo» badge.
 */
import type { ReactNode } from "react";
import { fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Cliente } from "../kit/cliente";
import { EstBadge } from "../kit/EstBadge";
import { Monto, moneyText } from "../kit/Monto";
import { TERMS, TERMS_CORTO, porTipo, totales, vencimiento, type VentaVM } from "./ventasView";
import { pctCobrado } from "../snapshot/pct";

export type Tier = 1 | 2 | 3;
const pequeno = "block whitespace-normal text-xs font-normal leading-4 text-ink-muted";

/** Wraps a figure that is provisional because a cost is missing: the reason shows on hover and is in the badge. */
const Prov = ({ m, children }: { m: VentaVM; children: ReactNode }) => (m.inc ? <span title={m.why}>{children}</span> : <>{children}</>);

function Cobrado({ m }: { m: VentaVM }) {
  const p = pctCobrado(m.v);
  const antes = m.v.cobrado_antes_del_1_dic_con_iva;
  return (
    <div className="ml-auto w-24 whitespace-normal text-right">
      <span>{p} %</span>
      <div role="img" aria-label={`${p} % cobrado (con IVA)`} className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-canvas-sunken">
        <i className="crm-grow-x block h-full origin-left bg-ink-muted" style={{ width: `${Math.min(100, p)}%` }} />
      </div>
      {m.fin.length ? <span className={pequeno}>adelantado por la financiera (factoring); el cliente aún no le paga</span> : null}
      {antes ? <span className={pequeno}>+ {moneyText(antes, { base: "con_iva" })} cobrados antes del 1 dic: no entran en las cuentas de los socios</span> : null}
    </div>
  );
}

function Falta({ m }: { m: VentaVM }) {
  if (!m.n) return <EstBadge kind="real"><span className="sr-only">al día: </span>nada</EstBadge>;
  const tip = `${m.n} pendientes: ${porTipo(m.items)}\n${m.items.map((f) => `• ${f.texto}`).join("\n")}`;
  return <Badge tone="warn" title={tip}>{m.n}<span className="sr-only"> pendientes: {porTipo(m.items)}</span></Badge>;
}

function VentaCell({ m, hoy, tier }: { m: VentaVM; hoy: string; tier: Tier }) {
  const { v } = m;
  const f = m.fin[0];
  const t = f ? vencimiento(f, hoy) : null;
  return (
    <span className="block min-w-[9rem] max-w-[24rem] whitespace-normal py-1.5 text-left font-normal leading-snug">
      <Cliente n={m.nombre} />
      <span className={pequeno} title={`Condiciones de cobro: ${TERMS[v.condiciones_pago ?? ""] ?? "sin dato"}`}>
        Cot. {v.cotizacion ?? "sin número"} · {TERMS_CORTO[v.condiciones_pago ?? ""] ?? "cobro sin dato"}
      </span>
      {m.inc ? (
        <span className="mt-0.5 block" title={m.why}>
          <EstBadge kind="falta">falta un costo</EstBadge>
          <span className="mt-0.5 line-clamp-2 block text-xs text-warn">{m.porque}</span>
        </span>
      ) : null}
      {f && t ? (
        <span className={`mt-0.5 block text-xs ${t.tarde ? "text-bad" : "text-ink-muted"}`}>
          <span aria-hidden="true">{t.tarde ? "✕ " : "● "}</span>factura {f.factura} {t.corto}{m.fin.length > 1 ? ` · y ${m.fin.length - 1} más financiada${m.fin.length > 2 ? "s" : ""}` : ""}
        </span>
      ) : null}
      {m.razonAprox ? <span className={pequeno}>{m.razonAprox}</span> : null}
      {m.fin.some((x) => x.falta_liquidacion) ? (
        <span className="mt-0.5 block text-xs text-warn">
          cedida sin liquidar: <Monto clp={m.fin.filter((x) => x.falta_liquidacion).reduce((a, x) => a + x.monto_cedido_con_iva, 0)} base="con_iva" /> esperados de la financiera
        </span>
      ) : null}
      {v.repartida_el ? <span className={pequeno}>repartida el {fmtDate(v.repartida_el)}</span> : v.estado_reparto === "por_repartir" ? <span className="mt-0.5 block text-xs text-warn">por repartir</span> : null}
      {tier === 3 ? (
        <span className="mt-1 flex items-center gap-2">
          <span className="text-xs text-ink-muted">{m.fin.length ? "Adelantado por la financiera" : "Cobrado"} {pctCobrado(v)} % (con IVA)</span>
          <Falta m={m} />
        </span>
      ) : null}
    </span>
  );
}

function partTip(m: VentaVM, k: "ganado" | "total") {
  return m.T[k] === m.Sb[k] ? undefined : `Tatiana ${moneyText(m.T[k])} · Sebastián ${moneyText(m.Sb[k])} (1 peso de redondeo)`;
}

export function VentasTable({ ms, etiqueta, tier, hoy, onOpen }: { ms: VentaVM[]; etiqueta: string; tier: Tier; hoy: string; onOpen: (m: VentaVM) => void }) {
  const t = totales(ms);
  const cols: Col<VentaVM>[] = [
    { key: "venta", label: "Venta", cell: (m) => <VentaCell m={m} hoy={hoy} tier={tier} />, total: (
      <span className="block whitespace-normal">Total {etiqueta.toLowerCase()}{t.provisorias ? <span className={pequeno}>incluye {t.provisorias} con un costo que falta (≈ provisoria)</span> : null}</span>
    ) },
    { key: "neta", label: "Venta neta", align: "right", cell: (m) => <Monto clp={m.v.venta.neto} contar />, total: <Monto clp={t.neta} contar /> },
    { key: "ganancia", label: "Ganancia neta", align: "right", cell: (m) => <Prov m={m}><Monto clp={m.v.ganancia.neto} estimado={m.v.ganancia.estimado || m.inc} contar /></Prov>, total: <Monto clp={t.ganancia} estimado={t.estimado} contar /> },
  ];
  if (tier === 1) {
    cols.push({
      key: "ganado", label: "Ya ganado (neto)", align: "right",
      cell: (m) => (
        <div title={partTip(m, "ganado")} className="whitespace-normal">
          <Prov m={m}><Monto clp={m.T.ganado} estimado={m.T.estimado || m.inc} contar /></Prov>
          <span className={pequeno}>+ <Monto clp={m.T.con_el_saldo} estimado={m.T.estimado || m.inc} className="whitespace-nowrap" /> neto con el saldo</span>
        </div>
      ),
      total: <div className="whitespace-normal"><Monto clp={t.ganado} estimado={t.estimado} contar /><span className={pequeno}>+ <Monto clp={t.saldo} estimado={t.estimado} className="whitespace-nowrap" /> con el saldo</span></div>,
    });
  }
  cols.push({
    key: "total", label: "Total de cada uno (neto)", align: "right",
    cell: (m) => (
      <div title={partTip(m, "total")} className="whitespace-normal">
        <Prov m={m}><Monto clp={m.T.total} estimado={m.T.estimado || m.inc} contar /></Prov>
        {tier > 1 ? <span className={pequeno}>ya ganado <Monto clp={m.T.ganado} estimado={m.T.estimado || m.inc} className="whitespace-nowrap" /></span> : null}
      </div>
    ),
    total: <div className="whitespace-normal"><Monto clp={t.total} estimado={t.estimado} contar />{tier > 1 ? <span className={pequeno}>ya ganado <Monto clp={t.ganado} estimado={t.estimado} className="whitespace-nowrap" /></span> : null}</div>,
  });
  if (tier < 3) {
    cols.push({ key: "cobrado", label: "Cobrado (con IVA)", align: "right", cell: (m) => <Cobrado m={m} />, total: <div className="ml-auto w-24 text-right">{t.pct} %</div> });
    cols.push({ key: "falta", label: "Qué falta", align: "right", cell: (m) => <Falta m={m} />, total: t.falta });
  }
  return <FinTable label={`Ventas: ${etiqueta.toLowerCase()}`} cols={cols} rows={ms} rowKey={(m) => m.v.caso_id} onOpen={onOpen} rowLabel={(m) => `Abrir la venta de ${m.nombre.texto}, cotización ${m.v.cotizacion ?? "sin número"}`} maxHeight="none" empty="No hay ventas con ese filtro." />;
}
