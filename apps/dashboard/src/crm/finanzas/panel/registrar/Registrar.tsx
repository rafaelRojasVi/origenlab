/**
 * «Registrar»: the ONE «¿Qué pasó?» drawer, opened with `registrarAbrir(preset?)` from any tab (mounted once by `FinShell`).
 * Step 1 picks one of eight plain choices (arrow keys + Enter); step 2 is one sentence to fill in and an optional receipt
 * (uploaded for real). Saving is `guardar(accion)`: the existing command runs, the snapshot is reloaded and the toast says what
 * changed, with «Deshacer». Presets are accepted as in `formulario.formularioInicial` (and `f29` as an alias of impuesto).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Drawer, Segmented } from "../../../ui";
import { DOC_ACCEPT, docProblem } from "../../nueva/docsApi";
import { fetchGastos, type GastoRow } from "../../nueva/gastosApi";
import { usePanel } from "../shell/store";
import type { RegistrarPreset, Socio } from "../snapshot/types";
import { Campos } from "./Campos";
import { accionDe, formularioInicial, normalizarPreset, problemas, quienConfirma, TIPOS, type Form } from "./formulario";
import { useRegistrandoComo } from "./registrandoComo";

const ids = new WeakMap<object, number>();
let siguiente = 0;
const idDe = (o: object): number => { if (!ids.has(o)) ids.set(o, ++siguiente); return ids.get(o) as number; };

export function Registrar() {
  const { registrar: preset } = usePanel();
  return preset ? <Hoja key={idDe(preset)} preset={preset} /> : null;
}

function Hoja({ preset }: { preset: RegistrarPreset }) {
  const { S, guardar, guardando, registrarCerrar } = usePanel();
  const [me, setMe] = useRegistrandoComo();
  const p = useMemo<RegistrarPreset>(() => normalizarPreset(preset) ?? {}, [preset]);
  const [f, setF] = useState<Form | null>(() => (p.tipo ? formularioInicial(S, p.tipo, p, me) : null));
  const [errores, setErrores] = useState<Array<[string, string]>>([]);
  const [filas, setFilas] = useState<GastoRow[] | null | "error">(null);
  const cuerpo = useRef<HTMLDivElement>(null);
  const ff = f ? { ...f, me } : null;
  const titulo = ff ? TIPOS.find((t) => t.id === ff.tipo)?.titulo ?? "Registrar" : "¿Qué pasó?";
  const pideFilas = ff?.tipo === "pago_proveedor";

  useEffect(() => {
    if (!pideFilas || filas !== null) return;
    let vivo = true;
    fetchGastos().then((d) => vivo && setFilas(d.rows), () => vivo && setFilas("error"));
    return () => { vivo = false; };
  }, [pideFilas, filas]);

  useEffect(() => {
    // the drawer focuses its ✕ first; move to the first useful control right after
    const t = window.setTimeout(() => {
      const el = f ? ["r-cliente", "r-ced", "r-monto"].map((i) => document.getElementById(i)).find((x) => x && (x.tagName !== "SELECT" ? x.id === "r-monto" || !(x as HTMLInputElement).value : !(x as HTMLSelectElement).value || (x as HTMLSelectElement).value === "|")) : cuerpo.current?.querySelector<HTMLElement>("[data-tipo]");
      el?.focus();
    }, 90);
    return () => window.clearTimeout(t);
  }, [f === null, f?.tipo]); // eslint-disable-line react-hooks/exhaustive-deps

  const elegir = (tipo: Form["tipo"]) => { setErrores([]); setF(formularioInicial(S, tipo, p, me)); };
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
    const filasOk = Array.isArray(filas) ? filas : [];
    const P = problemas(S, ff, filasOk);
    setErrores(P);
    if (P.length) { document.getElementById(P[0][0])?.focus(); return; }
    const accion = accionDe(S, ff, filasOk);
    if (accion) void guardar(accion, { alTerminar: registrarCerrar });
  };
  const pista = ff ? pistaDe(ff) : "";
  const sinComando = ff?.tipo === "impuesto" && !!ff.nota;

  return (
    <Drawer open onClose={registrarCerrar} title={titulo} label="Registrar" busy={guardando}
      actions={<div className="flex items-center gap-2 text-xs text-ink-muted"><span id="r-me-l">Registrando como</span><Segmented<Socio> label="Registrando como" value={me} onChange={setMe} options={[{ value: "tatiana", label: "Tatiana" }, { value: "sebastian", label: "Sebastián" }]} /></div>}
      footer={ff
        ? <div className="flex items-center gap-2"><Button variant="quiet" className="mr-auto" onClick={() => { setErrores([]); setF(null); }} disabled={guardando}>Elegir otra cosa</Button><Button variant="primary" type="submit" form="r-form" disabled={guardando || sinComando}>{guardando ? "Guardando…" : "Guardar"}</Button></div>
        : <div className="flex justify-end"><Button variant="secondary" onClick={registrarCerrar}>Cancelar</Button></div>}>
      <div ref={cuerpo}>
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
            <Campos S={S} f={ff} setF={(g) => setF((prev) => (prev ? g(prev) : prev))} malos={errores.map((x) => x[0])} filas={filas} />
            <p id="r-hint" className="text-xs text-ink-muted">{pista}</p>
            {errores.length ? <div role="alert" className="rounded-md border border-bad/30 bg-bad-bg px-3 py-2 text-[13px] text-bad">{errores.map((x) => x[1]).join(" ")}</div> : null}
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
        <Button variant="secondary" onClick={() => ref.current?.click()}>{archivo ? "Cambiar archivo" : "Adjuntar archivo"}</Button>
        <span aria-live="polite" className="min-w-0 flex-1 break-words text-xs text-ink-muted">{archivo ? `Comprobante: ${archivo.name}. Se sube al guardar.` : "Sin archivo: se registra igual y queda marcado «sin comprobante»."}</span>
      </div>
      {problema ? <p role="alert" className="text-xs text-bad">{problema}</p> : null}
      <input ref={ref} type="file" hidden accept={DOC_ACCEPT} aria-labelledby="r-flbl" onChange={(e) => { const x = e.target.files?.[0] ?? null; e.target.value = ""; const pr = x ? docProblem(x) : null; setProblema(pr); onChange(pr ? null : x); }} />
    </div>
  );
}

/** The line under the amount: what the figure means. */
function pistaDe(f: Form): string {
  if (f.tipo === "cobro" || f.tipo === "pago_proveedor" || f.tipo === "gasto") return "Monto con IVA, en pesos.";
  if (f.tipo === "factoring") return "Lo que depositó la financiera, en pesos, sin IVA. La cesión y el depósito se guardan juntos.";
  if (f.tipo === "impuesto") return "Pesos. Un impuesto pagado no lleva IVA.";
  return `Pesos. Es un movimiento de plata entre socios: no lleva IVA. Lo confirma ${quienConfirma(f.me)}.`;
}
