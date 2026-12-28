/**
 * «Lo que viene»: the calendar column shown on every tab (rendered by `FinShell`, which gives it the snapshot).
 * Top to bottom: the company's cash today (bank + what was registered this session, the rule folded), the 90-day
 * line of the COMPANY account, Sebastián's own import payments apart (never mixed into the line), three filter
 * chips, then the list by week (or a three-month grid). Port of proto/screens/calendario.js; logic in `calendarioModel.ts`.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { Segmented } from "../../../ui";
import { dayLabel } from "../../calendarioWeeks";
import { BancoBoton } from "../banco/BancoSheet";
import { Monto, moneyText } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { usePanel } from "../shell/store";
import type { PanelSnapshot } from "../snapshot/types";
import { CalList, MonthView, type Ctx } from "./CalRows";
import { CashLine } from "./CashLine";
import { buildModel, destOf, keyOf, presetOf, type Filters } from "./calendarioModel";

const MES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** The view the owner left (list or month, chips) survives a tab change: each tab mounts the column again. */
const memory: { mode: "lista" | "mes"; f: Filters } = { mode: "lista", f: { entra: true, sale: true, imp: true } };
export const resetCalendarMemory = () => { memory.mode = "lista"; memory.f = { entra: true, sale: true, imp: true }; };

function Sebastian({ m }: { m: Ctx["m"] }) {
  const { total, sinDia, items, nota } = m.seb;
  if (!(total || sinDia) || !items.length) return null;
  const months: string[] = [];
  let und = 0;
  items.forEach((x) => { if (!x.fecha) und++; else { const mm = MES[Number(x.fecha.slice(5, 7)) - 1]; if (!months.includes(mm)) months.push(mm); } });
  const when = months.length === 1 ? ` en ${months[0]}` : months.length > 1 ? ` entre ${months[0]} y ${months[months.length - 1]}` : "";
  return (
    <div className="mt-1 rounded-md bg-person-s/15 px-2 py-0.5">
      <Plegable
        titulo={<span className="inline-flex items-start gap-1.5 text-left text-[11px] font-semibold text-ink"><span aria-hidden="true" className="mt-1 inline-block h-2 w-2 shrink-0 rounded-full bg-person-s" /><span title={`Sebastián tiene que poner, con su plata, lo de las importaciones${when}`}>Sebastián pone <Monto clp={total + sinDia} estimado /> en total{und ? ` (con día ${moneyText(total, { estimado: true })} · sin día ${moneyText(sinDia, { estimado: true })})` : ""}</span></span>}
      >
        <ul className="grid gap-1 pt-1 text-[11px] text-ink">
          {items.map((x, i) => (
            <li key={i}>
              <b className="block">{x.fecha ? dayLabel(x.fecha) : "sin día"}{x.estimado || !x.fecha ? " · fecha supuesta" : ""}</b>
              <span className="text-ink-muted">{moneyText(x.monto, { estimado: x.estimado })} · {String(x.texto || "").split(" · ")[0].replace(/ \([^)]*\)/g, "")}</span>
            </li>
          ))}
        </ul>
        <p className="mt-1 text-[11px] text-ink-muted">{(nota && `${nota.split(". ")[0].replace(/\.$/, "")}.`) || "No sale de la cuenta de la empresa: lo paga él con su plata y se le devuelve como capital."}{sinDia ? ` Sin día: ${moneyText(sinDia, { estimado: true })}; ya está en el total de arriba.` : ""}</p>
      </Plegable>
    </div>
  );
}

export function CalendarColumn({ S }: { S: PanelSnapshot }) {
  const { ir, registrarAbrir } = usePanel();
  const m = useMemo(() => buildModel(S), [S]);
  const [mode, setModeState] = useState(memory.mode);
  const [f, setFState] = useState<Filters>(memory.f);
  const [day, setDay] = useState<string | null>(null);
  const [shown, setShown] = useState<Set<string>>(new Set());
  const setMode = (v: "lista" | "mes") => { memory.mode = v; setModeState(v); };
  const toggle = (k: keyof Filters) => setFState((p) => { memory.f = { ...p, [k]: !p[k] }; return memory.f; });

  // rows that were not there on the last render slide in (300 ms; off under reduced motion)
  const keys = useMemo(() => [...m.dated, ...m.undated, ...m.late].map(keyOf), [m]);
  const prev = useRef<Set<string> | null>(null);
  const fresh = useMemo(() => new Set(prev.current ? keys.filter((k) => !prev.current!.has(k)) : []), [keys]);
  useEffect(() => { prev.current = new Set(keys); }, [keys]);

  const c: Ctx = {
    m, ventas: S.ventas, f, shown, fresh,
    toggleSrc: (k) => setShown((p) => { const n = new Set(p); if (!n.delete(k)) n.add(k); return n; }),
    go: (e) => { const d = destOf(e, S.ventas); if (d) ir(d.tab, "id" in d ? d.id : undefined); },
    reg: (e) => { const p = presetOf(e, S.ventas, m.today); if (p) registrarAbrir(p); },
  };
  const bank = m.bank;
  const cajaFuente = bank ? [bank.detalle, bank.fuente].filter(Boolean).join(". ") : S.calendario.caja_empresa.nota ?? "";
  return (
    <section aria-label="Calendario" className="rounded-lg border border-line bg-canvas-raised p-3">
      <h2 className="sr-only">Lo que viene</h2>
      <div className="flex items-center justify-between gap-1.5">
        <div role="group" aria-label="Filtros" className="flex min-w-0 gap-1">
          {([["entra", "Entra"], ["sale", "Sale"], ["imp", "Impuestos"]] as const).map(([k, label]) => (
            <button
              key={k}
              type="button"
              aria-pressed={f[k]}
              onClick={() => toggle(k)}
              className="inline-flex h-6 items-center gap-0.5 rounded-full border border-line-strong bg-canvas-raised px-1.5 text-[11px] font-medium text-ink-muted hover:text-ink aria-pressed:border-ink aria-pressed:bg-canvas-sunken aria-pressed:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
            ><span aria-hidden="true" className={f[k] ? "" : "opacity-0"}>✓</span>{label}</button>
          ))}
        </div>
        <div className="shrink-0"><Segmented<"lista" | "mes"> label="Vista del calendario" value={mode} onChange={setMode} options={[{ value: "lista", label: "Lista" }, { value: "mes", label: "Mes" }]} /></div>
      </div>

      <section aria-label="Caja de la empresa hoy" className="mt-1">
        <div className="flex items-baseline justify-between gap-2">
          <h3 className="text-xs font-semibold text-ink-muted">Caja de la empresa hoy</h3>
          <span className="text-lg font-bold leading-tight tracking-tight text-ink" aria-live="polite"><Monto clp={m.open} contar /></span>
        </div>
        <Plegable titulo={`banco al ${dayLabel(bank?.fecha ?? S.calendario.caja_empresa.al)}${m.session ? ` ${m.session < 0 ? "−" : "+"} ${moneyText(Math.abs(m.session))} anotados` : ""} · ¿Cómo se calcula?`}>
          <div className="grid gap-1.5 text-[11px] text-ink-muted">
            <p>La línea sigue <b className="text-ink">solo la cuenta de la empresa</b>: el saldo del banco más lo que anotas hoy en «Registrar», los cobros que entran y los impuestos (F29, Tesorería) que salen. Lo que paga Sebastián de importación va aparte, abajo.</p>
            <p>Regla: lo que anotas hoy se suma a la caja de hoy y deja de contarse como futuro; así anotar un cobro no empeora el pronóstico.</p>
            <p>Lectura del banco: {cajaFuente || "sin dato"}{m.session ? ` Anotado desde esa lectura: ${moneyText(m.session)}.` : ""}</p>
            <ul className="flex flex-wrap gap-x-3 text-ink" aria-label="Cómo se lee la línea">
              <li className="inline-flex items-center gap-1.5"><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="var(--color-accent-strong)" strokeWidth="2" /></svg>Con lo real</li>
              <li className="inline-flex items-center gap-1.5"><svg width="22" height="8" aria-hidden="true"><line x1="0" x2="22" y1="4" y2="4" stroke="var(--color-accent-strong)" strokeWidth="2" strokeDasharray="5 4" /></svg>Desde lo estimado</li>
            </ul>
            <p>Cobros de clientes con IVA; impuestos y cuotas en pesos, tal como vienen (los giros, con los recargos de Tesorería cuando se leyó). Un día supuesto nunca cae en fin de semana ni feriado. El botón «i» de cada fila dice de dónde sale el dato.</p>
          </div>
        </Plegable>
      </section>

      <div className="mt-1"><BancoBoton variant="quiet" etiqueta={bank ? "Anotar un saldo más nuevo" : "Anotar el saldo del banco"} /></div>
      <div className="mt-0.5"><CashLine m={m} pron={S.calendario.pronostico} /></div>
      <Sebastian m={m} />

      <div className="mt-1.5">{mode === "mes" ? <MonthView c={c} day={day} setDay={setDay} /> : <CalList c={c} />}</div>
    </section>
  );
}
