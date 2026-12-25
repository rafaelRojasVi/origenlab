/**
 * «Por registrar»: what the system proposes, derived from the snapshot on every render (nothing is stored).
 * Three rows show, the rest fold under «Ver las N restantes». «Confirmar» mutates through `apply` (so
 * «Deshacer» works); a proposal that needs a form opens the registrar with a preset and leaves once that
 * registration exists in the snapshot. «No es esto» hides a proposal until «Mostrar» (the hidden ids live in the panel
 * store, so they survive a change of tab); undo is in its toast.
 */
import { useId, useState, type CSSProperties } from "react";
import { Badge, Button, EmptyState, Panel, toast } from "../../../ui";
import { prefersReducedMotion, useLeave } from "../../../useLeave";
import { moneyText } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { IrLink } from "./IrLink";
import { SHOW, confirmarTraspasos, porConfirmar, propuestas, quienConfirma, textoPropuesta, textoTraspaso, type Propuesta } from "./resumenView";

const LEAVE_MS = 180;

function Fila({ p, onConfirmar, onAnotar, onOcultar }: { p: Propuesta; onConfirmar: () => void; onAnotar: () => void; onOcultar: () => void }) {
  const { leaving, leave } = useLeave(p);
  const label = textoPropuesta(p);
  const salir = (fn: () => void) => {
    leave();
    window.setTimeout(fn, prefersReducedMotion() ? 0 : LEAVE_MS);
  };
  const a = p.accion;
  return (
    <li className={`flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-0.5 ${leaving ? "crm-row-out" : ""}`}>
      <span className="w-20 shrink-0"><Badge tone={p.tono}>{p.etiqueta}</Badge></span>
      <div className="min-w-0 flex-1 basis-72 text-[13px]" title={p.tip}>
        <p className="text-ink">{p.antes}{p.negrita ? <b>{p.negrita}</b> : null}{p.despues}</p>
        {p.sub ? <p className="text-xs text-ink-faint">{p.sub}</p> : null}
      </div>
      <div className="flex items-center gap-1">
        {a.tipo === "confirmar" ? <Button variant="quiet" aria-label={`Confirmar: ${label}`} onClick={() => salir(onConfirmar)}>Confirmar</Button> : null}
        {a.tipo === "anotar" ? <Button variant="quiet" aria-label={`Anotar: ${label}`} onClick={onAnotar}>Anotar</Button> : null}
        {a.tipo === "ir" ? <IrLink tab={a.tab} id={a.id} quiet label={`${a.texto}: ${label}`}>{a.texto}</IrLink> : null}
        <Button variant="quiet" aria-label={`No es esto: ${label}`} onClick={() => salir(onOcultar)}>No es esto</Button>
      </div>
    </li>
  );
}

export function PorRegistrar() {
  const { S, apply, registrarAbrir, ocultas, setOcultas } = usePanel();
  const [mas, setMas] = useState(false);
  const idMas = useId();
  const todas = propuestas(S, new Set());
  const L = propuestas(S, ocultas);
  const nOcultas = todas.length - L.length;
  const nTr = L.filter((p) => p.accion.tipo === "confirmar").length;

  const confirmar = (p: Propuesta) => {
    if (p.accion.tipo !== "confirmar") return;
    const x = p.accion.mv;
    apply(`Confirmado: ${textoTraspaso(x)} de ${moneyText(x.monto)} (lo confirma ${quienConfirma(x)})`, (s) => confirmarTraspasos(s, [x.id]));
  };
  const confirmarTodos = () => {
    const xs = porConfirmar(S).filter((x) => !ocultas.has(`tr-${x.id}`));
    apply(`Confirmados ${xs.length} traspasos (${moneyText(xs.reduce((s, x) => s + x.monto, 0))})`, (s) => confirmarTraspasos(s, xs.map((x) => x.id)));
  };
  const ocultar = (p: Propuesta) => {
    setOcultas((prev) => new Set(prev).add(p.id));
    toast(p.accion.tipo === "confirmar" ? "Lo dejé «por confirmar». Sigue en Movimientos." : "Propuesta oculta. Arriba, en «Por registrar», puedes mostrarla otra vez.", "good", {
      action: { label: "Deshacer", onClick: () => setOcultas((prev) => new Set([...prev].filter((id) => id !== p.id))) },
    });
  };
  const mostrar = () => {
    const antes = ocultas;
    setOcultas(() => new Set());
    toast("Propuestas ocultas: otra vez a la vista", "good", { action: { label: "Deshacer", onClick: () => setOcultas(() => antes) } });
  };

  const fila = (p: Propuesta) => (
    <Fila key={p.id} p={p} onConfirmar={() => confirmar(p)} onAnotar={() => p.accion.tipo === "anotar" && registrarAbrir(p.accion.preset)} onOcultar={() => ocultar(p)} />
  );
  const resto = L.slice(SHOW);
  return (
    <section aria-labelledby="rs-por" className="crm-rise mt-4" style={{ "--i": 4 } as CSSProperties}>
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <h2 id="rs-por" className="text-[13px] font-semibold text-ink">Por registrar</h2>
        <span className="text-xs text-ink-faint">{L.length ? `${L.length} ${L.length === 1 ? "propuesta" : "propuestas"} del sistema; tú decides` : "nada pendiente"}</span>
        <div className="ml-auto flex items-center gap-2">
          {nOcultas > 0 ? <Button variant="quiet" onClick={mostrar}>{nOcultas === 1 ? "Mostrar la propuesta oculta" : `Mostrar las ${nOcultas} ocultas`}</Button> : null}
          {nTr > 1 ? <Button variant="secondary" onClick={confirmarTodos}>Confirmar los {nTr} traspasos</Button> : null}
        </div>
      </div>
      {L.length === 0 ? (
        <EmptyState title="Todo al día">No queda nada por registrar.</EmptyState>
      ) : (
        <Panel>
          <ul className="divide-y divide-line">{L.slice(0, SHOW).map(fila)}</ul>
          {resto.length ? (
            <>
              <ul id={idMas} hidden={!mas} className="divide-y divide-line border-t border-line">{resto.map(fila)}</ul>
              <div className="flex flex-wrap items-center gap-3 border-t border-line px-3 py-1">
                <Button variant="quiet" aria-expanded={mas} aria-controls={idMas} onClick={() => setMas((v) => !v)}>{mas ? "Ver menos" : `Ver las ${resto.length} restantes`}</Button>
                <span className="ml-auto text-[11px] text-ink-faint">Traspasos en pesos, sin IVA · facturas con IVA</span>
              </div>
            </>
          ) : null}
        </Panel>
      )}
    </section>
  );
}
