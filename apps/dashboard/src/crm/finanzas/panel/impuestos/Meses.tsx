/** «Meses anteriores»: the F29 of each month as a finance table; a month with no row says «falta registrar». Folded closed. */
import { useState } from "react";
import { Badge, Button, Drawer, fmtDate } from "../../../ui";
import { FinTable, type Col } from "../../nueva/FinTable";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { periodText } from "../../nueva/impuestosCalc";
import type { Panel as PanelApi } from "../shell/store";
import { mesesAnteriores, type FilaMes } from "./mesesView";

const num = (n: number | null | undefined) => (n == null ? <span className="text-ink-faint">sin dato</span> : <Monto clp={n} />);

export function Meses({ S, registrarAbrir }: Pick<PanelApi, "S" | "registrarAbrir">) {
  const filas = mesesAnteriores(S), [abierto, setAbierto] = useState<string | null>(null);
  const fila = filas.find((x) => x.periodo === abierto);
  const registrar = (f: FilaMes) => registrarAbrir({ tipo: "impuesto", periodo: f.periodo, ...(f.p?.pagado ? { monto: f.p.pagado } : {}), ...(f.p?.pagado_el ? { fecha: f.p.pagado_el } : {}) });
  const cols: Col<FilaMes>[] = [
    { key: "mes", label: "Mes", cell: (f) => <span className="inline-flex items-center gap-2"><span className="font-semibold text-ink">{periodText(f.periodo)}</span>{f.falta ? <Badge tone="warn">falta registrar</Badge> : f.giro ? <Badge tone="neutral" glyph={false}>IVA en giro</Badge> : null}</span> },
    { key: "deb", label: "IVA débito", align: "right", cell: (f) => (f.p ? num(f.p.debito) : "—") },
    { key: "cred", label: "IVA crédito", align: "right", cell: (f) => (f.p ? num(f.p.credito) : "—") },
    { key: "rem", label: "Remanente que venía", align: "right", cell: (f) => (f.p ? num(f.p.remanente_anterior) : "—") },
    { key: "ppm", label: "PPM", align: "right", cell: (f) => (f.p ? num(f.p.ppm) : "—") },
    { key: "pag", label: "Pagado", align: "right", cell: (f) => (f.p ? num(f.p.pagado) : "—") },
    { key: "fecha", label: "Fecha de pago", cell: (f) => (f.p?.pagado_el ? fmtDate(f.p.pagado_el) : "—") },
  ];
  return (
    <Plegable titulo={`Meses anteriores (${filas.length})`} className="rounded-lg border border-line bg-canvas-raised px-3 py-2.5">
      <div className="space-y-2 pt-2">
        <FinTable label="F29 de meses anteriores, montos en pesos" cols={cols} rows={filas} rowKey={(f) => f.periodo} maxHeight="none" empty="Todavía no hay meses declarados."
          rowClass={(f) => (f.falta ? "bg-warn-bg" : "")} onOpen={(f) => (f.p && !f.falta ? setAbierto(f.periodo) : registrar(f))} />
        <div><Button variant="quiet" onClick={() => registrar(filas.find((f) => f.falta) ?? filas[0] ?? { periodo: S.impuestos.proximo_f29?.periodo ?? "", p: null, giro: null, falta: true })}>+ Registrar un F29</Button></div>
        <p className="text-[11px] text-ink-faint">«IVA débito» es el IVA de las ventas del mes y «IVA crédito» el de las compras. El remanente que viene puede diferir un poco del que dejó el mes anterior: se reajusta por UTM. Montos con IVA.</p>
      </div>
      {fila?.p ? (
        <Drawer open onClose={() => setAbierto(null)} title={`F29 de ${periodText(fila.periodo)}`}>
          {fila.p.nota ? <p className="text-[13px] text-ink">{fila.p.nota}</p> : null}
          {fila.giro ? <p className="text-[13px] text-ink">El IVA de este mes pasó a un giro de <Monto clp={fila.giro.saldo_sii} base="con_iva" /> (saldo en el SII).</p> : null}
          <Fuente>{fila.p.fuente}</Fuente>
        </Drawer>
      ) : null}
    </Plegable>
  );
}
