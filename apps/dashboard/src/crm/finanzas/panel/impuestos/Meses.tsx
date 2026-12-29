/** «Meses anteriores»: the F29 of each month as a finance table; a month with no row says «falta registrar». Folded closed. */
import { useState } from "react";
import { Badge, Button, ConfirmDialog, Drawer, fmtDate } from "../../../ui";
import type { IvaMonth } from "../../financeApi";
import { F29Sheet } from "../../nueva/F29Sheet";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { periodText } from "../../nueva/impuestosCalc";
import { usePanel, type Panel as PanelApi } from "../shell/store";
import { ElegirMes } from "./ElegirMes";
import { mesesAnotables, mesesAnteriores, type FilaMes } from "./mesesView";

const num = (n: number | null | undefined, base?: "iva" | "ppm") => (n == null ? <span className="text-ink-faint">sin dato</span> : <Monto clp={n} base={base} />);

/** The few fields of the old month the sheet reads (`period`, what is recorded, the estimate), from the snapshot's month. */
const comoMes = (f: FilaMes, estimado: number | null): IvaMonth => ({ period: f.periodo, to_pay: estimado, recorded: f.p ? { version: f.p.version ?? 1, ppm_rate: f.p.ppm_tasa, ppm_amount: f.p.ppm, f29_total: f.p.total_f29 || null, paid_on: f.p.pagado_el, paid_amount: f.p.pagado || null, notes: f.p.nota ?? null } : null } as unknown as IvaMonth);

export function Meses({ S }: Pick<PanelApi, "S" | "registrarAbrir">) {
  const filas = mesesAnteriores(S), [abierto, setAbierto] = useState<string | null>(null), [quita, setQuita] = useState<FilaMes | null>(null), [anotando, setAnotando] = useState<FilaMes | null>(null), [eligiendo, setEligiendo] = useState(false);
  const { guardar } = usePanel();
  const fila = filas.find((x) => x.periodo === abierto), todos = mesesAnotables(S);
  const cols: Col<FilaMes>[] = [
    { key: "mes", label: "Mes", cell: (f) => <span className="inline-flex items-center gap-2"><span className="font-semibold text-ink">{periodText(f.periodo)}</span>{f.falta ? <Badge tone="warn">falta anotar</Badge> : f.giro ? <Badge tone="neutral" glyph={false}>IVA en giro</Badge> : null}</span> },
    { key: "deb", label: "IVA débito", align: "right", cell: (f) => (f.p ? num(f.p.debito, "iva") : "—") },
    { key: "cred", label: "IVA crédito", align: "right", cell: (f) => (f.p ? num(f.p.credito, "iva") : "—") },
    { key: "rem", label: "Remanente que venía", align: "right", cell: (f) => (f.p ? num(f.p.remanente_anterior, "iva") : "—") },
    { key: "ppm", label: "PPM", align: "right", cell: (f) => (f.p ? num(f.p.ppm, "ppm") : "—") },
    { key: "pag", label: "Pagado al SII", align: "right", cell: (f) => (f.p ? (f.p.pagado ? num(f.p.pagado) : <span className="text-ink-faint" title="Nadie anotó un pago de este mes; mira la nota del mes">sin pago anotado</span>) : "—") },
    { key: "fecha", label: "Fecha de pago", cell: (f) => (f.p?.pagado_el ? fmtDate(f.p.pagado_el) : "—") },
    { key: "acc", label: "", align: "right", cell: (f) => <Button variant={f.falta ? "secondary" : "quiet"} onClick={(e) => { e.stopPropagation(); setAnotando(f); }} aria-label={`${f.falta ? "Anotar" : "Corregir"} el F29 de ${periodText(f.periodo)}`}>{f.falta ? "Anotar el F29" : "Corregir el F29"}</Button> },
  ];
  return (
    <Plegable titulo={`Meses anteriores (${filas.length})`} className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
      <div className="space-y-2 pt-2">
        <FinTable label="F29 de meses anteriores, montos en pesos" cols={cols} rows={filas} rowKey={(f) => f.periodo} maxHeight="none" empty="Todavía no hay meses declarados."
          rowClass={(f) => (f.falta ? "bg-warn-bg" : "")} onOpen={(f) => (f.p && !f.falta ? setAbierto(f.periodo) : setAnotando(f))} />
        <div><Button variant="quiet" onClick={() => setEligiendo(true)}>+ Anotar el F29 de un mes</Button></div>
        <p className="text-[11px] text-ink-faint">«Anotar el F29» guarda lo que dice el formulario del SII (total, PPM y pago) y manda sobre el cálculo del mes. «IVA débito» es el IVA de las ventas del mes y «IVA crédito» el de las compras. El remanente que viene puede diferir un poco del que dejó el mes anterior: se reajusta por UTM. «Pagado al SII» es lo que se anotó como pagado; «sin pago anotado» no quiere decir que no se pagó.</p>
      </div>
      {fila?.p ? (
        <Drawer open onClose={() => setAbierto(null)} title={`F29 de ${periodText(fila.periodo)}`}>
          {fila.p.nota ? <p className="text-[13px] text-ink">{fila.p.nota}</p> : null}
          {fila.giro ? <p className="text-[13px] text-ink">El IVA de este mes pasó a un giro de <Monto clp={fila.giro.saldo_sii} base="iva" /> (saldo en el SII).</p> : null}
          <Fuente>{fila.p.fuente}</Fuente>
          {fila.p.version ? <div><Button variant="quiet" onClick={() => setQuita(fila)}>Quitar este F29</Button></div> : null}
        </Drawer>
      ) : null}
      {quita?.p ? (
        <ConfirmDialog title={`Quitar el F29 de ${periodText(quita.periodo)}`} requireReason reasonMax={500} confirmLabel="Quitar el F29"
          lines={[`El mes vuelve a «falta anotar» y el IVA se calcula de nuevo con las facturas y compras registradas. La fila no se borra: queda en el Registro con tu motivo.`,
            ...(quita.p.pagado_el ? [`Este F29 tiene un pago anotado (${quita.p.pagado.toLocaleString("es-CL")} pesos el ${fmtDate(quita.p.pagado_el)}): también se quita ese pago, solo del registro de la app; nada se paga ni se devuelve en el SII.`] : []),
            "«Deshacer» anota el F29 otra vez con los mismos valores."]}
          onCancel={() => setQuita(null)} onConfirm={(motivo) => { const m = quita; setQuita(null); setAbierto(null); void guardar({ k: "f29_quitar", periodo: m.periodo, motivo, conPago: !!m.p?.pagado_el }); }} />
      ) : null}
      {eligiendo && todos.length ? <ElegirMes meses={todos} inicial={(todos.find((f) => f.falta) ?? todos[0]).periodo} onClose={() => setEligiendo(false)} onElegir={(m) => { setEligiendo(false); setAnotando(m); }} /> : null}
      {anotando ? <F29Sheet month={comoMes(anotando, S.impuestos.proximo_f29?.periodo === anotando.periodo ? S.impuestos.proximo_f29.a_pagar : null)} today={S.meta.fecha_datos} onClose={() => setAnotando(null)} onSaved={() => undefined}
        onGuardar={(args) => guardar({ k: "f29_mes", periodo: anotando.periodo, args })} /> : null}
    </Plegable>
  );
}
