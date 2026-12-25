/**
 * «Registrar»: the ONE «¿Qué pasó?» drawer, opened with `registrarAbrir(preset?)` from any tab (mounted once by `FinShell`).
 * Step 1 picks one of eight plain choices (arrow keys + Enter); step 2 is one sentence to fill in, a receipt (file NAME only)
 * and the live «Cómo queda» strip. Saving is `apply(label, S => registrar(S, form))`: instant, no confirm dialog, «Deshacer» in the toast.
 * Presets are accepted as in `modelo.formularioInicial` (cobro / pago_proveedor / gasto / entrega / devolucion / adelanto /
 * factoring / impuesto, and `f29` as an alias of impuesto).
 */
import { useEffect, useMemo, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Button, Drawer, Segmented } from "../../../ui";
import { clp } from "../../nueva/plataCalc";
import { usePanel } from "../shell/store";
import type { RegistrarPreset, Socio } from "../snapshot/types";
import { Campos } from "./Campos";
import { ComoQueda } from "./ComoQueda";
import { calcular, formularioInicial, normalizarPreset, problemas, registrar, rotuloDe, TIPOS, type Form } from "./modelo";
import { NOMBRE } from "./efectos";
import { useRegistrandoComo } from "./registrandoComo";

const ids = new WeakMap<object, number>();
let siguiente = 0;
const idDe = (o: object): number => { if (!ids.has(o)) ids.set(o, ++siguiente); return ids.get(o) as number; };
const hora = () => new Date().toLocaleTimeString("es-CL", { hour: "2-digit", minute: "2-digit" });

export function Registrar() {
  const { registrar: preset } = usePanel();
  return preset ? <Hoja key={idDe(preset)} preset={preset} /> : null;
}

function Hoja({ preset }: { preset: RegistrarPreset }) {
  const { S, apply, registrarCerrar } = usePanel();
  const [me, setMe] = useRegistrandoComo();
  const p = useMemo<RegistrarPreset>(() => normalizarPreset(preset) ?? {}, [preset]);
  const [f, setF] = useState<Form | null>(() => (p.tipo ? formularioInicial(S, p.tipo, p, me) : null));
  const [errores, setErrores] = useState<Array<[string, string]>>([]);
  const cuerpo = useRef<HTMLDivElement>(null);
  const ff = f ? { ...f, me } : null;
  const titulo = ff ? TIPOS.find((t) => t.id === ff.tipo)?.titulo ?? "Registrar" : "¿Qué pasó?";

  useEffect(() => {
    // the drawer focuses its ✕ first; move to the first useful control right after
    const t = window.setTimeout(() => {
      const el = f ? ["r-cliente", "r-ced", "r-prov", "r-monto"].map((i) => document.getElementById(i)).find((x) => x && (x.tagName !== "SELECT" ? x.id === "r-monto" || !(x as HTMLInputElement).value : !(x as HTMLSelectElement).value || (x as HTMLSelectElement).value === "|")) : cuerpo.current?.querySelector<HTMLElement>("[data-tipo]");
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
  const guardar = (e: FormEvent) => {
    e.preventDefault();
    if (!ff) return;
    const P = problemas(S, ff);
    setErrores(P);
    if (P.length) { document.getElementById(P[0][0])?.focus(); return; }
    const label = `Registrado: ${rotuloDe(S, ff, calcular(S, ff))}`;
    apply(label, (cur) => registrar(cur, ff, hora()));
    registrarCerrar();
  };
  const calc = ff ? calcular(S, ff) : null;
  const pista = ff ? pistaDe(S, ff, calc?.D) : "";

  return (
    <Drawer open onClose={registrarCerrar} title={titulo} label="Registrar"
      actions={<div className="flex items-center gap-2 text-xs text-ink-muted"><span id="r-me-l">Registrando como</span><Segmented<Socio> label="Registrando como" value={me} onChange={setMe} options={[{ value: "tatiana", label: "Tatiana" }, { value: "sebastian", label: "Sebastián" }]} /></div>}
      footer={ff
        ? <div className="flex items-center gap-2"><Button variant="quiet" className="mr-auto" onClick={() => { setErrores([]); setF(null); }}>Elegir otra cosa</Button><Button variant="primary" type="submit" form="r-form">Guardar</Button></div>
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
          <form id="r-form" noValidate onSubmit={guardar} className="space-y-4">
            <Campos S={S} f={ff} setF={(g) => setF((prev) => (prev ? g(prev) : prev))} malos={errores.map((x) => x[0])} />
            <p id="r-hint" className="text-xs text-ink-muted">{pista}</p>
            {errores.length ? <div role="alert" className="rounded-md border border-bad/30 bg-bad-bg px-3 py-2 text-[13px] text-bad">{errores.map((x) => x[1]).join(" ")}</div> : null}
            <div aria-live="polite" className="space-y-1.5">
              {calc?.warn.map((t) => <p key={t} className="rounded-md border border-warn/30 bg-warn-bg px-3 py-2 text-[13px] text-warn">! {t}</p>)}
              {calc?.subs.map((t) => <p key={t} className="text-xs text-ink-muted">{t}</p>)}
            </div>
            <ComoQueda S={S} f={ff} />
            <Adjuntar nombre={ff.archivo} onChange={(archivo) => setF((prev) => (prev ? { ...prev, archivo } : prev))} />
          </form>
        )}
      </div>
    </Drawer>
  );
}

function Adjuntar({ nombre, onChange }: { nombre: string; onChange: (n: string) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <div className="space-y-1">
      <span id="r-flbl" className="block text-xs font-medium text-ink">Comprobante (opcional)</span>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" onClick={() => ref.current?.click()}>Adjuntar archivo</Button>
        <span aria-live="polite" className="min-w-0 flex-1 break-words text-xs text-ink-muted">{nombre ? `Comprobante: ${nombre} (aquí solo se guarda el nombre).` : "Sin archivo: se registra igual y queda marcado «sin comprobante». Aquí solo se guarda el nombre del archivo."}</span>
      </div>
      <input ref={ref} type="file" hidden accept=".pdf,image/*" aria-labelledby="r-flbl" onChange={(e) => onChange(e.target.files?.[0]?.name ?? "")} />
    </div>
  );
}

/** The line under the amount: what the figure means (neto / IVA) for this kind. */
function pistaDe(S: Parameters<typeof calcular>[0], f: Form, D: number | undefined): string {
  const M = f.monto;
  if (f.tipo === "cobro" || f.tipo === "pago_proveedor" || f.tipo === "gasto") {
    if (f.tipo === "gasto" && f.iva === "no") return "Sin factura: no hay IVA que recuperar. Baja la ganancia por el monto completo.";
    if (!M) return "Monto con IVA, en pesos. Se muestra el neto y el IVA.";
    const fx = f.tipo === "cobro" ? S.ventas.find((v) => v.caso_id === f.ventaId)?.facturas.find((x) => String(x.folio) === f.factura) : undefined;
    const real = !!fx && fx.neto > 0 && fx.total_con_iva > 0;
    const neto = real && fx ? Math.round((M * fx.neto) / fx.total_con_iva) : Math.round(M / 1.19);
    return `Con IVA. Neto ${real ? "" : "≈ "}${clp(neto)} + IVA ${real ? "" : "≈ "}${clp(M - neto)}${real ? " (según la factura)." : " (19 %)."}`;
  }
  if (f.tipo === "factoring") return D != null ? `Lo depositado no lleva IVA. Descuento ${f.tocado ? "" : "≈ "}${clp(D)} según ${f.tocado ? "lo que escribiste." : "el promedio de las cesiones anteriores."}` : "Lo que depositó la financiera, en pesos.";
  if (f.tipo === "impuesto") return "Pesos. Un impuesto pagado no lleva IVA.";
  return `Pesos. Es un movimiento de plata entre socios: no lleva IVA. Lo confirma ${NOMBRE[f.me === "tatiana" ? "sebastian" : "tatiana"]}.`;
}

