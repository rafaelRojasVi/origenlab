/** Step 2 of «Registrar»: the fields of each kind, each blank under its own visible label (required ones marked), and the same money and date boxes everywhere. */
import type { ReactNode } from "react";
import { SelectInput } from "../../../ui";
import type { GastoRow } from "../../nueva/gastosApi";
import { shortName } from "../../nueva/gastosCalc";
import { remaining } from "../../nueva/paymentCalc";
import { clp } from "../../nueva/plataCalc";
import type { PanelSnapshot, Socio } from "../snapshot/types";
import { FechaInput } from "../kit/FechaInput";
import { MontoInput } from "../kit/MontoInput";
import { cedibles, CATEGORIAS, elegirVenta, facturasPagables, impuestosPagables, listaPagable, repartoDeEntrega, SIN_IVA, sumaDeFilas, ventasAbiertas, type Form, type PagoModo } from "./formulario";

const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const SEL = "h-11 text-[14px]";
const NOTA = "queda guardado, pero no entra en las cifras de Tatiana ni de Sebastián.";
const QUIEN: Array<{ value: Socio; label: string }> = [{ value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }];
/** «Pago a proveedor»: the three cases, in plain words, with what each one does. */
const MODOS_PAGO: Array<{ id: PagoModo; titulo: string; ayuda: string }> = [
  { id: "empresa", titulo: "La empresa pagó desde su cuenta", ayuda: "Salió de la cuenta de la empresa. No cambia lo que puso Sebastián." },
  { id: "socio", titulo: "Sebastián pagó con su propia plata", ayuda: "Un pedido queda como Entrega suya (por confirmar). Una compra con factura solo anota quién pagó: su Entrega se registra aparte." },
  { id: "aun_no", titulo: "Todavía no se pagó", ayuda: "Solo anotas el día en que se pagará, para el calendario. No cuenta como pagado." },
];

const Obligatorio = () => <><span aria-hidden="true" className="text-bad"> *</span><span className="sr-only"> (obligatorio)</span></>;
/** One blank with its label ABOVE it; `req` marks it (the star is for the eye, «obligatorio» for the screen reader). */
function Campo({ id, texto, req, ayuda, children }: { id: string; texto: string; req?: boolean; ayuda?: string; children: ReactNode }) {
  return (
    <div className="space-y-1">
      <label htmlFor={id} className="block text-xs font-medium text-ink">{texto}{req ? <Obligatorio /> : null}</label>
      {children}
      {ayuda ? <p className="text-xs text-ink-muted">{ayuda}</p> : null}
    </div>
  );
}
const Cuadricula = ({ children }: { children: ReactNode }) => <div className="grid gap-3 sm:grid-cols-2">{children}</div>;
/** A choice of two or three, as buttons of a comfortable size (the dashboard's own segmented control is 24 px tall). */
function Opciones<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Array<{ value: T; label: string }>; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1.5">
      {options.map((o) => <button key={o.value} type="button" aria-pressed={o.value === value} onClick={() => onChange(o.value)} className={`min-h-11 rounded-md border px-3 text-[13px] font-medium focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${o.value === value ? "border-brand-600 bg-canvas-sunken text-ink" : "border-line-strong bg-canvas-raised text-ink-muted hover:text-ink"}`}>{o.label}</button>)}
    </div>
  );
}
const INPUT_TEXTO = "h-11 w-full rounded-md border border-line-strong bg-canvas-raised px-3 text-[14px] text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600";

/** `filas`: the rows a «Pago a proveedor» can cover (the Gastos read), `null` while it loads, `"error"` when it failed. */
export function Campos({ S, f, setF, malos, filas, errores = [] }: { S: PanelSnapshot; f: Form; setF: (g: (p: Form) => Form) => void; malos: string[]; filas: GastoRow[] | null | "error"; errores?: Array<[string, string]> }) {
  const set = (patch: Partial<Form>) => setF((p) => ({ ...p, ...patch }));
  /** The error of each field, right under it (and named by the field with `aria-describedby`). */
  const Err = ({ ids }: { ids: string[] }) => <>{errores.filter(([id]) => ids.includes(id)).map(([id, m]) => <p key={id} id={`${id}-error`} role="alert" className="text-xs text-bad">{m}</p>)}</>;
  const desc = (id: string, extra = "") => [extra, errores.some(([e]) => e === id) ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  const venta = S.ventas.find((v) => v.caso_id === f.ventaId) ?? null;
  const fecha = (texto: string, antesDelInicio?: string) => (
    <Campo id="r-fecha" texto={texto} req>
      <FechaInput id="r-fecha" label={texto} value={f.fecha} hoy={S.meta.fecha_datos} invalid={malos.includes("r-fecha")} inicioCuentas={S.meta.inicio_cuentas} antesDelInicio={antesDelInicio}
        onChange={(iso) => set({ fecha: iso })} onConfirmada={(ok) => setF((p) => (p.fechaOk === ok ? p : { ...p, fechaOk: ok }))} onError={(m) => setF((p) => (p.fechaError === m ? p : { ...p, fechaError: m }))} />
      <Err ids={["r-fecha"]} />
    </Campo>
  );
  const monto = (texto: string) => (
    <Campo id="r-monto" texto={texto} req>
      <MontoInput id="r-monto" label={texto} describedBy={desc("r-monto", "r-hint")} invalid={malos.includes("r-monto")} value={f.monto} onChange={(n) => set({ monto: n, tocado: true })} onError={(m) => setF((p) => (p.montoError === m ? p : { ...p, montoError: m }))} />
      <Err ids={["r-monto"]} />
    </Campo>
  );

  if (f.tipo === "cobro") {
    const clientes = [...new Set([...ventasAbiertas(S).map((v) => v.cliente), ...(venta ? [venta.cliente] : [])])];
    const cliente = venta?.cliente ?? "";
    const delCliente = cliente ? S.ventas.filter((v) => v.cliente === cliente && (v.por_cobrar_con_iva > 0 || v.caso_id === f.ventaId)) : [];
    const vOpts = delCliente.map((v) => ({ value: v.caso_id, label: `${v.cotizacion ? `${v.cotizacion} · ` : ""}${clp(v.por_cobrar_con_iva)} por cobrar` }));
    const alElegir = (v: typeof venta) => setF((p) => elegirVenta(S, { ...p, tocado: false, monto: 0 }, v));
    return (
      <>
        {f.nota ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota}</p> : null}
        <Cuadricula>
          {fecha("Fecha del cobro", `el cobro ${NOTA}`)}
          <Campo id="r-cliente" texto="Cliente" req>
            <SelectInput id="r-cliente" ariaLabel="Cliente" required className={SEL} value={cliente} placeholder="elige el cliente" invalid={malos.includes("r-cliente")} describedBy={desc("r-cliente")} options={clientes.map((c) => ({ value: c, label: corto(c, 34) }))}
              onChange={(c) => { const vs = S.ventas.filter((v) => v.cliente === c && v.por_cobrar_con_iva > 0); alElegir(vs.length === 1 ? vs[0] : null); }} />
            <Err ids={["r-cliente"]} />
          </Campo>
          <Campo id="r-venta" texto="Venta" req>
            <SelectInput id="r-venta" ariaLabel="Venta" required className={SEL} value={f.ventaId} placeholder={vOpts.length ? "elige la venta" : "—"} options={vOpts} onChange={(id) => alElegir(S.ventas.find((v) => v.caso_id === id) ?? null)} />
          </Campo>
          {venta ? (
            <Campo id="r-factura" texto="Qué se cobra">
              <SelectInput id="r-factura" ariaLabel="Factura" className={SEL} value={f.factura} onChange={(folio) => { const fx = facturasPagables(venta).find((x) => String(x.folio) === folio); setF((p) => ({ ...p, factura: folio, nota: undefined, monto: p.tocado ? p.monto : fx ? fx.saldo : 0 })); }}
                options={[...facturasPagables(venta).map((x) => ({ value: String(x.folio), label: `la factura ${x.folio} (saldo ${clp(x.saldo)})` })), { value: "", label: "un anticipo, aún sin factura" }]} />
            </Campo>
          ) : null}
          {monto("Monto cobrado, con IVA")}
        </Cuadricula>
        {venta?.anticipo && !f.factura ? (
          <div role="group" aria-label="El anticipo de esta venta" className="space-y-1.5 rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-[13px] text-ink">
            <p>Esta venta ya tiene un anticipo de <b className="tabular-nums">{clp(venta.anticipo.clp)}</b> anotado el {venta.anticipo.on.split("-").reverse().join("-")}. Una venta tiene un solo anticipo.</p>
            <label htmlFor="r-reemplaza" className="flex min-h-11 cursor-pointer items-start gap-2 py-1.5">
              <input id="r-reemplaza" type="checkbox" className="mt-0.5 size-5" checked={f.reemplaza} aria-invalid={malos.includes("r-reemplaza") || undefined} aria-describedby={desc("r-reemplaza")} onChange={(e) => set({ reemplaza: e.target.checked })} />
              <span>Cambiar el anticipo a {f.monto > 0 ? <b className="tabular-nums">{clp(f.monto)}</b> : "este monto"} (reemplaza al de {clp(venta.anticipo.clp)}; «Deshacer» lo devuelve)</span>
            </label>
            <Err ids={["r-reemplaza"]} />
            {facturasPagables(venta).length ? <p className="text-xs text-ink-muted">Si el cliente pagó una factura, elígela arriba: ese cobro se SUMA al anticipo (son plata distinta). Si el anticipo ya es parte de esa factura, no lo registres otra vez: usa «Ligar el anticipo a la factura» en la venta.</p> : <p className="text-xs text-ink-muted">Cuando la venta tenga factura, un cobro sobre la factura se SUMA al anticipo; si el anticipo ya es parte de la factura, se liga a ella desde la venta.</p>}
          </div>
        ) : null}
      </>
    );
  }
  if (f.tipo === "factoring") {
    const L = cedibles(S);
    if (!L.length) return <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota ?? "No hay ninguna factura con saldo para ceder. Si la financiera ya depositó una cesión anterior, está en Papeles."}</p>;
    return (
      <>
        {f.nota ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota}</p> : null}
        <Cuadricula>
          {fecha("Fecha de la cesión")}
          <Campo id="r-ced" texto="Factura que se cede" req>
            <SelectInput id="r-ced" ariaLabel="Factura que se cede" required className={SEL} value={`${f.ventaId}|${f.factura}`} invalid={malos.includes("r-ced")} describedBy={desc("r-ced")} placeholder={f.ventaId ? undefined : "elige la factura"}
              options={L.map((x) => ({ value: `${x.v.caso_id}|${x.folio}`, label: `la factura ${x.folio} · ${corto(x.v.cliente, 24)}` }))}
              onChange={(val) => { const [id, folio] = val.split("|"); setF((p) => ({ ...p, nota: undefined, ventaId: id, factura: folio })); }} />
            <Err ids={["r-ced"]} />
          </Campo>
          <Campo id="r-factora" texto="Financiera" req>
            <input id="r-factora" className={INPUT_TEXTO} value={f.factora} placeholder="nombre de la financiera" aria-invalid={malos.includes("r-factora") || undefined} aria-describedby={desc("r-factora")} onChange={(e) => set({ factora: e.target.value })} />
            <Err ids={["r-factora"]} />
          </Campo>
          <Campo id="r-factora-rut" texto="RUT de la financiera (opcional)">
            <input id="r-factora-rut" className={INPUT_TEXTO} value={f.factoraRut} placeholder="76.000.000-0" onChange={(e) => set({ factoraRut: e.target.value })} />
          </Campo>
          {monto("Monto depositado, sin IVA")}
        </Cuadricula>
      </>
    );
  }
  if (f.tipo === "pago_proveedor") {
    const L = Array.isArray(filas) ? listaPagable(S, filas).filter((r) => f.pago !== "aun_no" || r.refs.supplier_order_id) : [];
    const picked = f.pedidos;
    const solo = Array.isArray(filas) && picked.length > 0 && picked.every((id) => filas.find((r) => r.id === id)?.refs.supplier_order_id);
    const elSocio = f.pago === "socio";
    const aunNo = f.pago === "aun_no";
    const varias = picked.length > 1 && !aunNo && !(elSocio && solo);
    const toggle = (id: string) => setF((p) => {
      const pedidos = p.pedidos.includes(id) ? p.pedidos.filter((x) => x !== id) : [...p.pedidos, id];
      const rows = Array.isArray(filas) ? filas : [];
      const ordenes = pedidos.length > 0 && pedidos.every((i) => rows.find((x) => x.id === i)?.refs.supplier_order_id);
      if (pedidos.length > 1 && !(p.pago === "socio" && ordenes)) return { ...p, pedidos, monto: sumaDeFilas(rows, pedidos) };
      const unica = pedidos.length === 1 ? rows.find((x) => x.id === pedidos[0]) : undefined;
      return { ...p, pedidos, monto: !p.tocado && unica ? remaining(unica) : p.monto };
    });
    return (
      <>
        <div role="radiogroup" aria-label="Cómo se pagó" className="grid gap-1.5">
          {MODOS_PAGO.map((m) => (
            <button key={m.id} type="button" role="radio" aria-checked={f.pago === m.id} onClick={() => set({ pago: m.id, pagoCon: m.id === "empresa" ? "tatiana" : "sebastian" })}
              className={`grid min-h-11 gap-0.5 rounded-lg border px-3 py-2 text-left transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600 ${f.pago === m.id ? "border-brand-600 bg-canvas-sunken" : "border-line-strong bg-canvas-raised hover:bg-canvas-sunken"}`}>
              <b className="text-[13px] font-semibold text-ink">{m.titulo}</b><span className="text-xs text-ink-muted">{m.ayuda}</span>
            </button>
          ))}
        </div>
        <Cuadricula>
          {fecha(aunNo ? "Día en que se pagará" : "Fecha del pago")}
          {aunNo ? null : varias ? <Campo id="r-monto-suma" texto="Monto con IVA (suma de lo elegido)"><p id="r-monto-suma" className="flex h-11 items-center font-semibold tabular-nums text-ink">{clp(f.monto)}</p></Campo> : monto("Monto con IVA")}
        </Cuadricula>
        <ListaCompras id="r-pedidos" legend={aunNo ? "Qué pedidos se pagarán" : "Qué se pagó"} req L={L} filas={filas} picked={picked} onToggle={toggle} invalid={malos.includes("r-pedidos")} describedBy={desc("r-pedidos")} />
        <Err ids={["r-pedidos"]} />
        {elSocio && solo ? (
          <Campo id="r-pagadoa" texto="Cómo pagó Sebastián"><Opciones label="Cómo pagó" value={f.pagadoA} options={[{ value: "empresa", label: "nos transfirió a nosotros" }, { value: "proveedor", label: "pagó directo al proveedor" }]} onChange={(v) => set({ pagadoA: v })} /></Campo>
        ) : null}
        {varias ? <p className="text-xs text-ink-muted">Con varias filas se paga lo que falta de cada una: el monto es la suma.</p> : null}
      </>
    );
  }
  if (f.tipo === "gasto") {
    const sin = SIN_IVA[f.categoria];
    return (
      <>
        <Cuadricula>
          {fecha("Fecha del gasto")}
          <Campo id="r-cat" texto="Qué fue" req><SelectInput id="r-cat" ariaLabel="Qué fue" required className={SEL} value={f.categoria} options={CATEGORIAS} onChange={(c) => set({ categoria: c })} /></Campo>
          <Campo id="r-pagocon" texto="Quién lo pagó" req><Opciones label="Pagó con" value={f.pagoCon} options={QUIEN} onChange={(v) => set({ pagoCon: v })} /></Campo>
          {monto(sin ? sin.bruto : "Monto con IVA")}
          {sin ? (
            <Campo id="r-retencion" texto={`${sin.retencion} (opcional, tal como sale en el papel)`}>
              <MontoInput id="r-retencion" label={sin.retencion} describedBy={desc("r-retencion")} invalid={malos.includes("r-retencion")} value={f.retencion} onChange={(n) => set({ retencion: n })} cero />
              <Err ids={["r-retencion"]} />
            </Campo>
          ) : null}
        </Cuadricula>
        <Campo id="r-det" texto="Detalle (opcional)"><input id="r-det" className={INPUT_TEXTO} value={f.detalle} placeholder="Ej.: hosting de diciembre" onChange={(e) => set({ detalle: e.target.value })} /></Campo>
      </>
    );
  }
  if (f.tipo === "entrega") {
    const L = Array.isArray(filas) ? listaPagable(S, filas).filter((r) => r.refs.supplier_order_id || r.refs.purchase_document_ids[0]) : [];
    const reparto = Array.isArray(filas) ? repartoDeEntrega(f, filas) : [];
    const separado = reparto.reduce((a, x) => a + x.linea.amount_clp, 0);
    const toggle = (id: string) => set({ compras: f.compras.includes(id) ? f.compras.filter((x) => x !== id) : [...f.compras, id] });
    return (
      <>
        <Cuadricula>
          {fecha("Fecha de la entrega", `la entrega ${NOTA}`)}
          {monto("Monto entregado")}
        </Cuadricula>
        <ListaCompras id="r-compras" legend="¿Con esa plata se pagaron compras? (opcional)" L={L} filas={filas} picked={f.compras} onToggle={toggle} vacio="No hay pedidos ni compras con saldo por pagar: la entrega se guarda sin separar." />
        {f.compras.length && f.monto > 0 ? <p className="text-xs text-ink-muted">{reparto.length ? `Se separa así: ${reparto.map((x) => `${clp(x.linea.amount_clp)} a ${corto(shortName(x.fila), 32)}`).join("; ")}${f.monto > separado ? "; el resto queda por separar" : ""}.` : "Esas compras no tienen saldo por pagar."}</p> : null}
      </>
    );
  }
  if (f.tipo === "devolucion") return <Cuadricula>{fecha("Fecha de la devolución", `la devolución ${NOTA}`)}{monto("Monto devuelto")}</Cuadricula>;
  if (f.tipo === "adelanto") return <Cuadricula>{fecha("Fecha del adelanto", `el adelanto ${NOTA}`)}{monto("Monto retirado")}</Cuadricula>;
  const E = impuestosPagables(S);
  return (
    <>
      {f.nota ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota}</p> : null}
      <Cuadricula>
        {fecha("Fecha del pago del impuesto")}
        <Campo id="r-imp" texto="Qué impuesto se pagó" req>
          <SelectInput id="r-imp" ariaLabel="Qué se pagó" required className={SEL} value={f.impEv} placeholder="elige el F29 o la cuota" invalid={malos.includes("r-imp")} describedBy={desc("r-imp")} options={E.map((e) => ({ value: e.id, label: `${e.fecha ? e.fecha.split("-").reverse().join("-") : "sin fecha"} · ${corto(e.texto, 52)}` }))}
            onChange={(id) => { const ev = E.find((x) => x.id === id); setF((p) => ({ ...p, impEv: id, monto: p.tocado || !ev?.monto ? p.monto : ev.monto })); }} />
          <Err ids={["r-imp"]} />
        </Campo>
        {monto("Monto pagado")}
      </Cuadricula>
    </>
  );
}

/** The purchases and orders still to pay, to tick (used by «Pago a proveedor» and by «Entrega de Sebastián»). */
function ListaCompras({ id, legend, req, L, filas, picked, onToggle, invalid, describedBy, vacio }: {
  id: string; legend: string; req?: boolean; L: GastoRow[]; filas: GastoRow[] | null | "error"; picked: string[]; onToggle: (id: string) => void; invalid?: boolean; describedBy?: string; vacio?: string;
}) {
  return (
    <fieldset id={id} aria-invalid={invalid || undefined} aria-describedby={describedBy} className="space-y-1">
      <legend className="text-xs font-medium text-ink">{legend}{req ? <Obligatorio /> : null}</legend>
      {filas === null ? <p className="text-xs text-ink-muted">Leyendo los pedidos y compras por pagar…</p> : filas === "error" ? <p role="alert" className="text-xs text-bad">No se pudo leer qué hay por pagar: cierra y vuelve a abrir.</p> : !L.length ? <p className="text-xs text-ink-muted">{vacio ?? "No hay pedidos ni compras con saldo por pagar. Los costos estimados de una cotización no se ofrecen: todavía no hay nada que pagar."}</p> : (
        <ul className="max-h-56 overflow-y-auto rounded-md border border-line p-1">
          {L.slice(0, 80).map((r, i) => (
            <li key={r.id}><label className="flex min-h-11 cursor-pointer items-start gap-2 rounded px-2 py-2 text-[13px] text-ink hover:bg-canvas-sunken"><input id={i === 0 ? `${id === "r-pedidos" ? "r-pedido" : "r-compra"}-0` : undefined} type="checkbox" className="mt-0.5 size-5" checked={picked.includes(r.id)} onChange={() => onToggle(r.id)} />
              <span className="min-w-0">{corto(shortName(r), 60)}<span className="block text-[11px] text-ink-muted">falta pagar {clp(remaining(r))} de {clp(r.total)}</span></span></label></li>
          ))}
        </ul>
      )}
    </fieldset>
  );
}
