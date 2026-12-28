/** «Cómo sale el F29»: the next F29 as a sum, line by line, each line real or estimated. Folded closed by default. */
import { Fragment } from "react";
import { fmtDate } from "../../../ui";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto, moneyText } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { dueText } from "../../nueva/impuestosCalc";
import { ivaDelMes, mesLabel } from "../papeles/papelesView";
import type { PanelSnapshot } from "../snapshot/types";
import { facturasCompra } from "../papeles/tipos";
import type { F29 } from "./tipos";

export interface LineaF29 { op: "" | "+" | "−"; texto: string; nota: string; monto: number; estimado: boolean; base?: "iva" | "ppm" }

/** The lines of the next F29 and what they add up to (the data's `a_pagar` is shown beside it, so a mismatch is visible). */
export function lineasF29(S: PanelSnapshot): { lineas: LineaF29[]; suma: number } | null {
  const f = S.impuestos.proximo_f29 as F29 | null;
  if (!f) return null;
  const { personal } = ivaDelMes(S, f.periodo);
  const ya = facturasCompra(S).filter((c) => c.periodo_sii === f.periodo && c.clasificacion === "personal" && c.no_incluir).reduce((a, c) => a + c.iva_recuperable, 0);
  const [y, m] = [Number(f.periodo.slice(0, 4)), Number(f.periodo.slice(5, 7))];
  const prev = new Date(y, m - 2, 1), prevKey = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, "0")}`;
  const pv = S.impuestos.periodos_f29.find((x) => x.periodo === prevKey);
  const guia = f.guia_sin_factura_debito ?? 0;
  const notaCredito = `facturas de compra de ${mesLabel(f.periodo)}${personal ? `; incluye ${moneyText(personal, { base: "con_iva" })} de una compra personal que hay que pasar a «No incluir» (en Papeles)` : ""}${ya ? `; ${moneyText(ya, { base: "con_iva" })} de una compra personal ya pasada a «No incluir»` : ""}; el IVA de importación aún no está (falta la DIN)`;
  const lineas: LineaF29[] = [
    { op: "", texto: "IVA de las ventas del mes (débito)", nota: f.debito_nota ?? "", monto: f.debito, estimado: true, base: "iva" },
    ...(guia ? [{ op: "+", texto: "IVA de una guía de despacho que aún no tiene factura", nota: "el cálculo la cuenta como venta del mes", monto: guia, estimado: true, base: "iva" } as LineaF29] : []),
    { op: "−", texto: "IVA de compras e importación (crédito)", nota: notaCredito, monto: f.credito, estimado: true, base: "iva" },
    { op: "−", texto: "Remanente del mes anterior", nota: `sobró de ${mesLabel(prevKey)}${pv ? `: ${pv.fuente}` : ""}`, monto: f.remanente_anterior, estimado: false, base: "iva" },
    { op: "+", texto: "PPM", nota: f.ppm_nota ?? "", monto: f.ppm, estimado: true, base: "ppm" },
  ];
  return { lineas, suma: lineas.reduce((a, l) => a + (l.op === "−" ? -l.monto : l.monto), 0) };
}

export function F29Suma({ S }: { S: PanelSnapshot }) {
  const f = S.impuestos.proximo_f29 as F29 | null, calc = lineasF29(S), sig = S.impuestos.siguiente_f29;
  if (!f || !calc) return null;
  return (
    <Plegable titulo={`Cómo sale el F29 de ${mesLabel(f.periodo)} (suma línea por línea)`} className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
      <div className="space-y-3 pt-2">
        <p className="text-[13px] text-ink-muted">Vence el {fmtDate(f.vence)} · {dueText(f.vence, S.calendario.hoy).replace("vence ", "")}. IVA y PPM.</p>
        <div className="grid grid-cols-[1.25rem_minmax(0,1fr)_auto_auto] items-baseline gap-x-3 text-[13px]">
          {calc.lineas.map((l, i) => (
            <Fragment key={l.texto}>
              <span aria-hidden="true" className={`border-t border-line py-2 text-center font-bold text-ink-faint ${i === 0 ? "border-t-0" : ""}`}>{l.op}</span>
              <span className={`border-t border-line py-2 ${i === 0 ? "border-t-0" : ""}`}><span className="text-ink">{l.texto}</span>{l.nota ? <small className="block text-[11px] text-ink-faint">{l.nota}</small> : null}</span>
              <b className={`border-t border-line py-2 text-right tabular-nums ${i === 0 ? "border-t-0" : ""}`}><Monto clp={l.monto} estimado={l.estimado} base={l.base} /></b>
              <span className={`border-t border-line py-2 text-right ${i === 0 ? "border-t-0" : ""}`}><EstBadge kind={l.estimado ? "estimado" : "real"} /></span>
            </Fragment>
          ))}
          <span aria-hidden="true" className="border-t-2 border-ink py-2 text-center font-bold">=</span>
          <b className="border-t-2 border-ink py-2 text-ink">A pagar (IVA + PPM)</b>
          <b className="border-t-2 border-ink py-2 text-right text-[15px] tabular-nums text-ink"><Monto clp={f.a_pagar} estimado={f.estimado} /></b>
          <span className="border-t-2 border-ink py-2 text-right"><EstBadge kind={f.estimado ? "estimado" : "real"} /></span>
        </div>
        {calc.suma !== f.a_pagar ? <p role="note" className="rounded-md border border-warn/30 bg-warn-bg px-3 py-2 text-[12px] text-warn">Aviso: las partes suman <Monto clp={calc.suma} /> y el dato dice <Monto clp={f.a_pagar} />.</p> : null}
        <Fuente>{f.fuente}</Fuente>
        {f.puente ? <p role="note" className="rounded-md border border-line bg-canvas-sunken px-3 py-1.5 text-[12px] text-ink">{f.puente.texto}</p> : null}
        {sig ? <p className="text-[12px] text-ink-muted">Después viene el F29 de {mesLabel(sig.periodo)}, que vence el {fmtDate(sig.vence)}: {sig.a_pagar !== null ? <>proyección <Monto clp={sig.a_pagar} estimado base={sig.solo_iva ? "iva" : undefined} />{sig.solo_iva ? " (sin PPM, sin ventas que aún no se ganan)" : ""}</> : "todavía sin monto"}{sig.rango ? <> (entre <Monto clp={sig.rango.min} estimado /> y <Monto clp={sig.rango.max} estimado />)</> : null}.</p> : null}
      </div>
    </Plegable>
  );
}
