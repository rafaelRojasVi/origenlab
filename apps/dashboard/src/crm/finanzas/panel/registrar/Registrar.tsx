/**
 * «Registrar»: the ONE «¿Qué pasó?» drawer, opened with `registrarAbrir(preset?)` from any tab (mounted once by `FinShell`).
 * Step 1 picks one of eight plain choices (arrow keys + Enter); step 2 is one sentence to fill in and an optional receipt
 * (uploaded for real). Saving is `guardar(accion)`: the existing command runs, the snapshot is reloaded and the toast says what
 * changed, with «Deshacer». Presets are accepted as in `formulario.formularioInicial` (and `f29` as an alias of impuesto).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { useMediaQuery } from "../../../motion";
import { Button, Drawer } from "../../../ui";
import { DOC_ACCEPT, docProblem } from "../../nueva/docsApi";
import { usePanel } from "../shell/store";
import { useYo } from "../shell/yo";
import type { RegistrarPreset } from "../snapshot/types";
import { Campos } from "./Campos";
import { accionDe, etiquetaGuardar, formularioInicial, normalizarPreset, problemas, SIN_IVA, TIPOS, type Form } from "./formulario";
import { queVaAPasar } from "./queVaAPasar";
import { useRepartoExacto } from "./useReparto";

const ids = new WeakMap<object, number>();
let siguiente = 0;
const idDe = (o: object): number => { if (!ids.has(o)) ids.set(o, ++siguiente); return ids.get(o) as number; };

export function Registrar() {
  const { registrar: preset } = usePanel();
  return preset ? <Hoja key={idDe(preset)} preset={preset} /> : <BotonFlotante />;
}

/** On a phone the header button scrolls away: this one stays at the bottom (above the safe area), and a spacer keeps it off the last lines. */
function BotonFlotante() {
  const { registrarAbrir } = usePanel();
  const telefono = useMediaQuery("(max-width: 767px)");
  if (!telefono) return null;
  return (
    <>
      <div aria-hidden="true" className="h-24" />
      <div className="fixed inset-x-0 bottom-0 z-30 flex justify-end border-t border-line bg-canvas-raised/95 px-4 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] backdrop-blur">
        <Button variant="primary" className="min-h-11 w-full" onClick={() => registrarAbrir()}>Registrar</Button>
      </div>
    </>
  );
}

function Hoja({ preset }: { preset: RegistrarPreset }) {
  const { S, guardar, guardando, registrarCerrar } = usePanel();
  const yo = useYo();
  const p = useMemo<RegistrarPreset>(() => normalizarPreset(preset) ?? {}, [preset]);
  const [f, setF] = useState<Form | null>(() => (p.tipo ? formularioInicial(S, p.tipo, p, yo) : null));
  /** What the form looked like when it opened: typed data is whatever differs, and only that is asked about before closing. */
  const base = useRef(f ? clave(f) : "");
  const [descartar, setDescartar] = useState<null | (() => void)>(null);
  const filas = S.salidas.rows; // what is left to pay comes with the panel read: no second read, and it moves with every save
  const cuerpo = useRef<HTMLDivElement>(null);
  const ff = f ? { ...f, yo } : null;
  const titulo = ff ? TIPOS.find((t) => t.id === ff.tipo)?.titulo ?? "Registrar" : "¿Qué pasó?";

  useEffect(() => {
    // the drawer focuses its ✕ first; move to the first useful control right after
    const t = window.setTimeout(() => {
      // the first thing still to fill in: an empty choice, the first order to tick, else the amount
      const vacio = (x: HTMLElement | null) => !!x && (x.tagName === "SELECT" ? !(x as HTMLSelectElement).value || (x as HTMLSelectElement).value === "|" : (x as HTMLInputElement).type === "checkbox" ? !(x as HTMLInputElement).checked : x.id === "r-monto" || !(x as HTMLInputElement).value);
      const el = f ? ["r-cliente", "r-ced", "r-imp", "r-pedido-0", "r-monto", "r-fecha"].map((i) => document.getElementById(i)).find(vacio) : cuerpo.current?.querySelector<HTMLElement>("[data-tipo]");
      el?.focus();
    }, 90);
    return () => window.clearTimeout(t);
  }, [f === null, f?.tipo]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegir = (tipo: Form["tipo"]) => { const nuevo = formularioInicial(S, tipo, p, yo); base.current = clave(nuevo); setF(nuevo); };
  const sucio = !!ff && clave(ff) !== base.current;
  /** Closing or going back with typed data asks first; Escape while asking means «seguir editando». */
  const intentar = (hacer: () => void) => { if (sucio && !guardando) setDescartar(() => hacer); else hacer(); };
  const cerrar = () => { if (descartar) setDescartar(null); else intentar(registrarCerrar); };
  useEffect(() => { if (descartar) document.getElementById("r-seguir")?.focus(); }, [descartar]);
  const alTeclear = (e: KeyboardEvent<HTMLDivElement>) => {
    const L = [...(cuerpo.current?.querySelectorAll<HTMLElement>("[data-tipo]") ?? [])];
    const i = L.indexOf(e.target as HTMLElement);
    const n = e.key === "ArrowDown" || e.key === "ArrowRight" ? i + 1 : e.key === "ArrowUp" || e.key === "ArrowLeft" ? i - 1 : e.key === "Home" ? 0 : e.key === "End" ? L.length - 1 : -2;
    if (i < 0 || n === -2) return;
    e.preventDefault();
    L[(n + L.length) % L.length].focus();
  };
  const alGuardar = (e: FormEvent) => {
    e.preventDefault();
    if (!ff) return;
    if (P.length) { document.getElementById(P[0][0] === "r-pedidos" ? "r-pedido-0" : P[0][0])?.focus(); return; }
    const accion = accionDe(S, ff, filas);
    if (accion) void guardar(accion, { alTerminar: registrarCerrar });
  };
  /** What stops «Guardar», live: the button says so instead of failing after the click. */
  const P = ff ? problemas(S, ff, filas) : [];
  /** Shown under their field only when they are more than «falta esto» (that one is the reason next to the button) and the box has not said it itself. */
  const errores = P.filter(([id, m]) => !/^(Escribe|Elige|Marca)/.test(m) && !(id === "r-monto" && ff?.montoError) && !(id === "r-fecha" && ff?.fechaError));
  const razon = P[0]?.[1] ?? "";
  const pista = ff ? pistaDe(ff) : "";
  const exacto = useRepartoExacto(ff?.ventaId ?? "", ff?.monto ?? 0, ff?.tipo === "cobro");
  const pasara = ff ? queVaAPasar(S, ff, filas, exacto) : [];
  const sinComando = ff?.tipo === "impuesto" && !!ff.nota && !ff.impEv;

  return (
    <Drawer open onClose={cerrar} title={titulo} label="Registrar" busy={guardando}
      actions={<p className="text-xs text-ink-muted">Registrando como: <b className="font-semibold text-ink">{yo.nombre}</b></p>}
      footer={ff
        ? (
          <div className="space-y-2">
            {razon && !sinComando ? <p id="r-razon" className="text-xs text-ink-muted">Todavía no se puede guardar: {razon.charAt(0).toLowerCase()}{razon.slice(1)}</p> : null}
            <div className="flex items-center gap-2"><Button variant="quiet" className="mr-auto min-h-11" onClick={() => intentar(() => setF(null))} disabled={guardando}>Elegir otra cosa</Button><Button variant="primary" className="min-h-11" type="submit" form="r-form" aria-describedby={razon ? "r-razon" : undefined} disabled={guardando || sinComando || P.length > 0}>{guardando ? "Guardando…" : etiquetaGuardar(ff)}</Button></div>
          </div>
        )
        : <div className="flex justify-end"><Button variant="secondary" className="min-h-11" onClick={cerrar}>Cancelar</Button></div>}>
      <div ref={cuerpo}>
        {descartar ? (
          <div role="alert" className="mb-3 space-y-2 rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-[13px] text-ink">
            <p>Escribiste datos que no se han guardado. Si sales, se pierden.</p>
            <div className="flex gap-2"><Button id="r-seguir" variant="secondary" className="min-h-11" onClick={() => setDescartar(null)}>Seguir editando</Button><Button variant="quiet" className="min-h-11" onClick={() => { const h = descartar; setDescartar(null); h(); }}>Descartar lo escrito</Button></div>
          </div>
        ) : null}
        {p.nota ? <p className="mb-3 rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink-muted">Viene de: {p.nota}</p> : null}
        {!ff ? (
          <div className="space-y-2" onKeyDown={alTeclear}>
            <p className="text-[13px] text-ink-muted">Elige lo que pasó (flechas ↑ ↓ y Enter, o el mouse). Después te pedimos solo lo necesario.</p>
            {TIPOS.map((t) => (
              <button key={t.id} type="button" data-tipo={t.id} onClick={() => elegir(t.id)}
                className="grid w-full gap-0.5 rounded-lg border border-line-strong bg-canvas-raised px-4 py-2.5 text-left transition-colors hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
                <b className="text-[14px] font-semibold text-ink">{t.titulo}</b><span className="text-xs text-ink-muted">{t.ayuda}</span>
              </button>
            ))}
          </div>
        ) : (
          <form id="r-form" noValidate onSubmit={alGuardar} className="space-y-4">
            <Campos S={S} f={ff} setF={(g) => setF((prev) => (prev ? g(prev) : prev))} malos={errores.map((x) => x[0])} errores={errores} filas={filas} />
            <p id="r-hint" className="text-xs text-ink-muted">{pista}</p>
            <section aria-label="Qué va a pasar" id="r-pasara" aria-live="polite" className="space-y-1 rounded-md border border-line bg-canvas-sunken px-3 py-2 text-[13px] text-ink">
              <h3 className="text-xs font-semibold text-ink-muted">Qué va a pasar al guardar</h3>
              {pasara.map((l, i) => <p key={i}>{l}</p>)}
            </section>
            {ff.tipo !== "impuesto" ? <Adjuntar archivo={ff.archivo} onChange={(archivo) => setF((prev) => (prev ? { ...prev, archivo } : prev))} /> : null}
          </form>
        )}
      </div>
    </Drawer>
  );
}

function Adjuntar({ archivo, onChange }: { archivo: File | null; onChange: (f: File | null) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [problema, setProblema] = useState<string | null>(null);
  return (
    <div className="space-y-1">
      <span id="r-flbl" className="block text-xs font-medium text-ink">Comprobante (opcional)</span>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" className="min-h-11" onClick={() => ref.current?.click()}>{archivo ? "Cambiar archivo" : "Adjuntar archivo"}</Button>
        <span aria-live="polite" className="min-w-0 flex-1 break-words text-xs text-ink-muted">{archivo ? `Comprobante: ${archivo.name}. Se sube al guardar.` : "Sin archivo: se registra igual y queda marcado «sin comprobante»."}</span>
      </div>
      {problema ? <p role="alert" className="text-xs text-bad">{problema}</p> : null}
      <input ref={ref} type="file" hidden accept={DOC_ACCEPT} aria-labelledby="r-flbl" onChange={(e) => { const x = e.target.files?.[0] ?? null; e.target.value = ""; const pr = x ? docProblem(x) : null; setProblema(pr); onChange(pr ? null : x); }} />
    </div>
  );
}

/** What the form's identity is: everything typed, to know whether closing would lose something. */
function clave(f: Form): string {
  return JSON.stringify({ ...f, archivo: f.archivo?.name ?? null, yo: null, tocado: null, nota: null, montoError: null, fechaError: null });
}

/** The line under the amount: what the figure means. */
function pistaDe(f: Form): string {
  if (f.tipo === "gasto" && SIN_IVA[f.categoria]) return `Pesos, bruto, tal como sale en ${f.categoria === "sueldos" ? "la liquidación" : "la boleta"}. No es «con IVA».`;
  if (f.tipo === "cobro" || f.tipo === "gasto") return "Monto con IVA, en pesos.";
  if (f.tipo === "pago_proveedor") return f.pago === "aun_no" ? "No se escribe monto: solo el día." : "Monto con IVA, en pesos.";
  if (f.tipo === "factoring") return "Lo que depositó la financiera, en pesos, sin IVA. La cesión y el depósito se guardan juntos.";
  if (f.tipo === "impuesto") return "Pesos. Un impuesto pagado no lleva IVA.";
  return "Pesos. Es un movimiento de plata entre socios: no lleva IVA.";
}
