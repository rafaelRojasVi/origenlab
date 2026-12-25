/**
 * «Movimientos»: «Plata que entró y salió». One finance table of every cash row and partner row, newest first, with the
 * bank-versus-records note, chips with counts, search, month totals, «Registrando como» (who may press «Confirmar»),
 * «Confirmar todas (N)», editing of date and amount in the cell, «Adjuntar», «Quitar» (all undoable) and the downloads.
 * Every change is `apply(label, S => model(S, …))` from `movimientosModelo.ts`; nothing is fetched or posted.
 */
import { useMemo, useState } from "react";
import { operatorApiUrl } from "../../../../api/operatorClient";
import { buttonClass, Button, Panel, SearchInput, Segmented, toast } from "../../../ui";
import { ChipBar } from "../../nueva/ChipBar";
import { RegistroPanel } from "../../nueva/RegistroPanel";
import { Monto } from "../kit/Monto";
import { NOMBRE } from "../registrar/efectos";
import { useRegistrandoComo } from "../registrar/registrandoComo";
import { FinShell } from "../shell/FinShell";
import { usePanel } from "../shell/store";
import type { Socio } from "../snapshot/types";
import { NotaBanco } from "./NotaBanco";
import { TablaMovimientos, type Acciones } from "./TablaMovimientos";
import { adjuntar, CHIPS, conteos, confirmar, confirmarTodas, csvDe, editarFecha, editarMonto, filas, pendientesDe, quitar, totalesPorMes, unidades, type ChipId, type Unidad } from "./movimientosModelo";
import { clp } from "../../nueva/plataCalc";

const mesTexto = (m: string) => new Intl.DateTimeFormat("es-CL", { month: "long", year: "numeric" }).format(new Date(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1, 1));
const hora = () => new Date().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });

function Contenido() {
  const { S, apply } = usePanel();
  const [me, setMe] = useRegistrandoComo();
  const [chip, setChip] = useState<ChipId>("todo");
  const [q, setQ] = useState("");
  const [historial, setHistorial] = useState(false);
  const [registro, setRegistro] = useState(false);
  const [abiertas, setAbiertas] = useState<ReadonlySet<string>>(new Set());
  const todas = useMemo(() => unidades(S), [S]);
  const cuentas = useMemo(() => conteos(todas, S, q), [todas, S, q]);
  const rows = useMemo(() => filas(todas, S, chip, q), [todas, S, chip, q]);
  const meses = useMemo(() => totalesPorMes(rows), [rows]);
  const mias = pendientesDe(S, me);
  const quitadas = S.movimientos.socios.filter((r) => r.estado === "quitada").length;
  const hist = S.movimientos.historial ?? [];

  /** Runs a model edit: refused edits say why instead of changing anything. */
  const editar = (label: string, hacer: (cur: typeof S) => typeof S | null, rechazo?: string): boolean => {
    if (!hacer(S)) { if (rechazo) toast(rechazo, "warn"); return false; }
    apply(label, (cur) => hacer(cur) ?? cur);
    return true;
  };
  const acc: Acciones = {
    me,
    fecha: (u, iso) => editar(`Fecha cambiada: ${u.label}`, (cur) => editarFecha(cur, u.key, iso, hora()), "La fecha no puede ser futura"),
    monto: (u, n) => editar(`Monto cambiado: ${u.label} a ${clp(n)}`, (cur) => editarMonto(cur, u.key, n, hora()), "Escribe un monto distinto de cero"),
    confirmar: (u) => void editar(`Confirmado por ${NOMBRE[me]}: ${u.label} de ${clp(u.monto)}`, (cur) => confirmar(cur, u.key, me, hora())),
    adjuntar: (u, nombre) => void editar(`Comprobante adjuntado: ${nombre}`, (cur) => adjuntar(cur, u.key, nombre, hora())),
    quitar: (u) => void editar(`Quitado: ${u.label} de ${clp(u.monto)}`, (cur) => quitar(cur, u.key, hora())),
  };
  const descargar = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csvDe(rows as Unidad[], S)], { type: "text/csv;charset=utf-8" }));
    a.download = `movimientos-finanzas-${S.meta.fecha_datos}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Descargado ${a.download} (${rows.length} movimientos; se abre en Excel)`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[20rem] flex-1 basis-[24rem]">
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Plata que entró y salió</h2>
          <p className="mt-1 max-w-[60ch] text-[13px] text-ink-muted">Todo lo que pasó por la cuenta de la empresa, y lo que los socios pusieron o sacaron. Cada cosa una vez, la más nueva arriba.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" aria-expanded={historial} onClick={() => setHistorial((v) => !v)}>Historial de cambios</Button>
          <Button variant="secondary" onClick={() => setRegistro(true)}>Registro completo</Button>
          <Button variant="secondary" onClick={descargar}>Descargar lo que se ve (CSV)</Button>
          <a className={buttonClass("secondary")} href={operatorApiUrl("/v2/workspace/finance/export.xlsx")} download>Descargar Excel</a>
        </div>
      </div>
      <NotaBanco S={S} />
      {historial ? (
        <Panel title="Historial de cambios de esta sesión" note="lo que registres, edites o quites aparece aquí; Deshacer lo saca de la lista" bodyClassName="px-3 py-2">
          {hist.length ? <ol className="space-y-1 text-[13px]">{hist.map((h, i) => <li key={i} className="grid grid-cols-[3.5rem_1fr] gap-3"><time className="tabular-nums text-ink-faint">{h.hora}</time><span className="text-ink">{h.texto}</span></li>)}</ol> : <p className="text-[13px] text-ink-muted">Todavía no hay cambios.</p>}
          <p className="mt-2 text-[11px] text-ink-faint">El registro completo (quién, cuándo y por qué) está en «Registro completo».</p>
        </Panel>
      ) : null}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput label="Buscar movimientos" placeholder="Buscar cliente, monto, fecha…" value={q} onChange={setQ} className="sm:w-72" />
        <span aria-live="polite" className="text-xs text-ink-muted">{rows.length} de {todas.length} movimientos{quitadas ? ` · ${quitadas} ${quitadas === 1 ? "quitado" : "quitados"} (no se muestra ni cuenta)` : ""}</span>
        <span className="flex-1" />
        <span className="flex items-center gap-2 text-xs text-ink-muted"><span>Registrando como</span>
          <Segmented<Socio> label="Registrando como" value={me} onChange={setMe} options={[{ value: "tatiana", label: "Tatiana" }, { value: "sebastian", label: "Sebastián" }]} /></span>
        <Button variant="secondary" disabled={!mias} title={mias ? `Confirma lo que ${NOMBRE[me]} tiene pendiente` : `No hay nada pendiente para ${NOMBRE[me]}`}
          onClick={() => editar(`Confirmado por ${NOMBRE[me]}: ${mias} ${mias === 1 ? "movimiento" : "movimientos"}`, (cur) => confirmarTodas(cur, me, hora()))}>Confirmar todas ({mias})</Button>
      </div>
      <ChipBar label="Filtros" value={chip} onChange={setChip} options={CHIPS.map((c) => ({ id: c.id, label: c.label, count: cuentas[c.id] }))} />
      {meses.length ? (
        <ul aria-label="Totales por mes" className="space-y-0.5 text-xs text-ink-muted">
          {meses.map((m) => (
            <li key={m.mes}><b className="inline-block font-semibold text-ink first-letter:uppercase">{mesTexto(m.mes)}</b> · {m.n} movimientos · entró <b className="font-semibold text-ink"><Monto clp={m.entro} /></b> · salió <b className="font-semibold text-ink"><Monto clp={m.salio} /></b> · diferencia <b className="font-semibold text-ink"><Monto clp={m.entro - m.salio} /></b>
              {m.fuera ? <> · <Monto clp={m.fuera} /> pagados directo por Sebastián (fuera de la caja)</> : null} <span className="text-ink-faint">(pesos; con IVA donde lo lleva)</span></li>
          ))}
        </ul>
      ) : null}
      <TablaMovimientos rows={rows} acc={acc} abiertas={abiertas} alternar={(k) => setAbiertas((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
      <p className="text-[11px] text-ink-faint">Fuente: la caja y los traspasos entre socios, más lo anotado aquí. Los cobros, los pagos a proveedor y los gastos van con IVA; las entregas, devoluciones y adelantos son plata entre socios y no llevan IVA; el financiamiento de factura (factoring) muestra lo que depositó la financiera. Haz clic en una fecha o en un monto para cambiarlo; Enter guarda y Escape cancela.</p>
      {registro ? <RegistroPanel title="Registro completo" onClose={() => setRegistro(false)} /> : null}
    </div>
  );
}

export function MovimientosTab() {
  return <FinShell active="movimientos">{() => <Contenido />}</FinShell>;
}
