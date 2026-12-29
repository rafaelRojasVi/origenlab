/** «Ojo esta semana»: at most seven alerts, each with a working link (`ir()`, or the calendar column for the cash alert). */
import { useId, useState, type CSSProperties } from "react";
import { Panel, buttonClass } from "../../../ui";
import { usePanel } from "../shell/store";
import { IrLink } from "./IrLink";
import { alertas, type Alerta } from "./resumenView";

/** The calendar is a right column from `xl`, and a closed «Lo que viene» fold above the content below it. */
function verCalendario() {
  const aside = document.querySelector<HTMLElement>('aside[aria-label="Lo que viene"]');
  const fold = [...document.querySelectorAll<HTMLDetailsElement>("details")].find((d) => d.querySelector("summary")?.textContent?.startsWith("Lo que viene"));
  const target = aside ?? fold;
  if (!target) return;
  if (fold && !aside) fold.open = true;
  target.setAttribute("tabindex", "-1");
  target.scrollIntoView({ block: "start" });
  target.focus({ preventScroll: true });
}

/** One line: what, the amount, the link. The detail (what it is based on) opens under it. */
function Fila({ a }: { a: Alerta }) {
  const { guardar, guardando } = usePanel();
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <li className="px-3 py-0.5">
      <div className="flex flex-wrap items-center gap-x-3 sm:flex-nowrap">
        <span aria-hidden="true" className="w-4 shrink-0 text-center text-[13px] font-bold text-warn">!</span>
        <p className="min-w-0 flex-1 basis-40 text-[13px] font-semibold text-ink sm:truncate" title={a.texto}>{a.texto}</p>
        {a.monto ? <span className="whitespace-nowrap text-[13px] font-semibold tabular-nums text-ink">{a.monto}</span> : null}
        {a.sub ? (
          <button type="button" aria-expanded={open} aria-controls={id} className={buttonClass("quiet")} onClick={() => setOpen((v) => !v)}>
            {open ? "Menos" : "Detalle"}
          </button>
        ) : null}
        {a.resuelve?.map((r) => <button key={r.etiqueta} type="button" disabled={guardando} aria-label={r.aria} className={buttonClass("secondary")} onClick={() => void guardar(r.accion)}>{r.etiqueta}</button>)}
        {a.destino === "calendario" ? (
          <button type="button" className={buttonClass("quiet")} onClick={verCalendario}>{a.enlace}</button>
        ) : (
          <IrLink tab={a.destino} quiet>{a.enlace}</IrLink>
        )}
      </div>
      {a.sub ? <p id={id} hidden={!open} className="ml-7 mt-0.5 text-xs text-ink-muted">{a.texto}. {a.sub}</p> : null}
    </li>
  );
}

export function Ojo() {
  const { S } = usePanel();
  const A = alertas(S);
  if (!A.length) return null;
  return (
    <section aria-labelledby="rs-ojo" className="crm-rise mt-4" style={{ "--i": 3 } as CSSProperties}>
      <h2 id="rs-ojo" className="mb-2 text-[13px] font-semibold text-ink">Ojo esta semana</h2>
      <Panel>
        <ul className="divide-y divide-line">
          {A.map((a) => <Fila key={a.id} a={a} />)}
        </ul>
      </Panel>
    </section>
  );
}
