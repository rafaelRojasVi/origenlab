/** Step 2 of «Registrar»: the fields of each kind, written as one sentence (the person fills in the blanks). */
import type { ReactNode } from "react";
import { Segmented, SelectInput, TextInput } from "../../../ui";
import { DayInput } from "../../nueva/DayInput";
import type { GastoRow } from "../../nueva/gastosApi";
import { shortName } from "../../nueva/gastosCalc";
import { remaining } from "../../nueva/paymentCalc";
import { clp } from "../../nueva/plataCalc";
import type { PanelSnapshot, Socio } from "../snapshot/types";
import { MontoInput } from "./MontoInput";
import { cedibles, CATEGORIAS, elegirVenta, facturasPagables, impuestosPagables, pagables, sumaDeFilas, ventasAbiertas, type Form } from "./formulario";

const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const Caja = ({ w, children }: { w: string; children: ReactNode }) => <span className={`inline-block max-w-full ${w}`}>{children}</span>;
const Frase = ({ children, grande = true }: { children: ReactNode; grande?: boolean }) => <div className={`flex flex-wrap items-center gap-x-2 gap-y-2 text-ink ${grande ? "text-[15px]" : "text-[13px]"}`}>{children}</div>;
const QUIEN: Array<{ value: Socio; label: string }> = [{ value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }];

/** `filas`: the rows a «Pago a proveedor» can cover (the Gastos read), `null` while it loads, `"error"` when it failed. */
export function Campos({ S, f, setF, malos, filas }: { S: PanelSnapshot; f: Form; setF: (g: (p: Form) => Form) => void; malos: string[]; filas: GastoRow[] | null | "error" }) {
  const set = (patch: Partial<Form>) => setF((p) => ({ ...p, ...patch }));
  const venta = S.ventas.find((v) => v.caso_id === f.ventaId) ?? null;
  const fecha = <Caja w="w-36"><DayInput id="r-fecha" label="Fecha" value={f.fecha} invalid={malos.includes("r-fecha")} onChange={(iso) => set({ fecha: iso })} /></Caja>;
  const monto = (label: string) => <MontoInput id="r-monto" label={label} describedBy="r-hint" invalid={malos.includes("r-monto")} value={f.monto} onChange={(n) => set({ monto: n, tocado: true })} />;
  const pagoCon = <Segmented label="Pagó con" value={f.pagoCon} options={QUIEN} onChange={(v) => set({ pagoCon: v })} />;

  if (f.tipo === "cobro") {
    const clientes = [...new Set([...ventasAbiertas(S).map((v) => v.cliente), ...(venta ? [venta.cliente] : [])])];
    const cliente = venta?.cliente ?? "";
    const delCliente = cliente ? S.ventas.filter((v) => v.cliente === cliente && (v.por_cobrar_con_iva > 0 || v.caso_id === f.ventaId)) : [];
    const vOpts = delCliente.map((v) => ({ value: v.caso_id, label: `${v.cotizacion ? `${v.cotizacion} · ` : ""}${clp(v.por_cobrar_con_iva)} por cobrar` }));
    const alElegir = (v: typeof venta) => setF((p) => elegirVenta(S, { ...p, tocado: false, monto: 0 }, v));
    return (
      <>
        {f.nota ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota}</p> : null}
        <Frase>El {fecha}
          <Caja w="w-48"><SelectInput id="r-cliente" ariaLabel="Cliente" value={cliente} placeholder="elige el cliente" invalid={malos.includes("r-cliente")} options={clientes.map((c) => ({ value: c, label: corto(c, 34) }))}
            onChange={(c) => { const vs = S.ventas.filter((v) => v.cliente === c && v.por_cobrar_con_iva > 0); alElegir(vs.length === 1 ? vs[0] : null); }} /></Caja>
          pagó {monto("Monto con IVA")} de la venta
          <Caja w="w-64"><SelectInput id="r-venta" ariaLabel="Venta" value={f.ventaId} placeholder={vOpts.length ? "elige la venta" : "—"} options={vOpts} onChange={(id) => alElegir(S.ventas.find((v) => v.caso_id === id) ?? null)} /></Caja>
        </Frase>
        {venta ? (
          <Frase grande={false}>Es el cobro de
            <Caja w="w-72"><SelectInput id="r-factura" ariaLabel="Factura" value={f.factura} onChange={(folio) => { const fx = facturasPagables(venta).find((x) => String(x.folio) === folio); setF((p) => ({ ...p, factura: folio, nota: undefined, monto: p.tocado ? p.monto : fx ? fx.saldo : 0 })); }}
              options={[...facturasPagables(venta).map((x) => ({ value: String(x.folio), label: `la factura ${x.folio} (saldo ${clp(x.saldo)})` })), { value: "", label: "un anticipo, aún sin factura" }]} /></Caja>
          </Frase>
        ) : null}
        {venta?.anticipo && !f.factura ? (
          <div role="group" aria-label="El anticipo de esta venta" className="space-y-1.5 rounded-md border border-warn/40 bg-warn-bg px-3 py-2 text-[13px] text-ink">
            <p>Esta venta ya tiene un anticipo de <b className="tabular-nums">{clp(venta.anticipo.clp)}</b> anotado el {venta.anticipo.on.split("-").reverse().join("-")}. Una venta tiene un solo anticipo.</p>
            <label htmlFor="r-reemplaza" className="flex cursor-pointer items-start gap-2">
              <input id="r-reemplaza" type="checkbox" className="mt-0.5" checked={f.reemplaza} aria-invalid={malos.includes("r-reemplaza") || undefined} onChange={(e) => set({ reemplaza: e.target.checked })} />
              <span>Cambiar el anticipo a {f.monto > 0 ? <b className="tabular-nums">{clp(f.monto)}</b> : "este monto"} (reemplaza al de {clp(venta.anticipo.clp)}; «Deshacer» lo devuelve)</span>
            </label>
            {facturasPagables(venta).length ? <p className="text-xs text-ink-muted">Si el cliente pagó una factura, elige la factura arriba: ese cobro se SUMA al anticipo (son plata distinta). Si el anticipo ya es parte de esa factura, no lo registres otra vez: usa «Ligar el anticipo a la factura» en la venta.</p> : <p className="text-xs text-ink-muted">Cuando la venta tenga factura, un cobro sobre la factura se SUMA al anticipo; si el anticipo ya es parte de la factura, se liga a ella desde la venta.</p>}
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
        <Frase>El {fecha} cedimos
          <Caja w="w-64"><SelectInput id="r-ced" ariaLabel="Factura que se cede" value={`${f.ventaId}|${f.factura}`} invalid={malos.includes("r-ced")} placeholder={f.ventaId ? undefined : "elige la factura"}
            options={L.map((x) => ({ value: `${x.v.caso_id}|${x.folio}`, label: `la factura ${x.folio} · ${corto(x.v.cliente, 24)}` }))}
            onChange={(val) => { const [id, folio] = val.split("|"); setF((p) => ({ ...p, nota: undefined, ventaId: id, factura: folio })); }} /></Caja>
          a
          <label htmlFor="r-factora" className="sr-only">Financiera</label><Caja w="w-56"><TextInput id="r-factora" value={f.factora} placeholder="nombre de la financiera" invalid={malos.includes("r-factora")} onChange={(v) => set({ factora: v })} /></Caja>
          y nos depositaron {monto("Monto depositado")}
        </Frase>
        <Frase grande={false}>RUT de la financiera (opcional) <label htmlFor="r-factora-rut" className="sr-only">RUT de la financiera</label><Caja w="w-40"><TextInput id="r-factora-rut" value={f.factoraRut} placeholder="76.000.000-0" onChange={(v) => set({ factoraRut: v })} /></Caja></Frase>
      </>
    );
  }
  if (f.tipo === "pago_proveedor") {
    const L = Array.isArray(filas) ? pagables(filas) : [];
    const picked = f.pedidos;
    const solo = Array.isArray(filas) && picked.length > 0 && picked.every((id) => filas.find((r) => r.id === id)?.refs.supplier_order_id);
    const varias = picked.length > 1 && !(f.pagoCon === "sebastian" && solo);
    const toggle = (id: string) => setF((p) => {
      const pedidos = p.pedidos.includes(id) ? p.pedidos.filter((x) => x !== id) : [...p.pedidos, id];
      const rows = Array.isArray(filas) ? filas : [];
      const ordenes = pedidos.length > 0 && pedidos.every((i) => rows.find((x) => x.id === i)?.refs.supplier_order_id);
      if (pedidos.length > 1 && !(p.pagoCon === "sebastian" && ordenes)) return { ...p, pedidos, monto: sumaDeFilas(rows, pedidos) };
      const unica = pedidos.length === 1 ? rows.find((x) => x.id === pedidos[0]) : undefined;
      return { ...p, pedidos, monto: !p.tocado && unica ? remaining(unica) : p.monto };
    });
    return (
      <>
        <Frase>El {fecha} {pagoCon} pagó {varias ? <b className="tabular-nums">{clp(f.monto)}</b> : monto("Monto con IVA")} a sus proveedores</Frase>
        <fieldset id="r-pedidos" aria-invalid={malos.includes("r-pedidos") || undefined} className="space-y-1">
          <legend className="text-xs font-medium text-ink">Qué se pagó</legend>
          {filas === null ? <p className="text-xs text-ink-muted">Leyendo los pedidos y compras por pagar…</p> : filas === "error" ? <p role="alert" className="text-xs text-bad">No se pudo leer qué hay por pagar: cierra y vuelve a abrir.</p> : !L.length ? <p className="text-xs text-ink-muted">No hay pedidos ni compras con saldo por pagar.</p> : (
            <ul className="max-h-56 space-y-1 overflow-y-auto rounded-md border border-line p-2">
              {L.slice(0, 80).map((r) => (
                <li key={r.id}><label className="flex cursor-pointer items-start gap-2 text-[13px] text-ink"><input type="checkbox" className="mt-0.5" checked={picked.includes(r.id)} onChange={() => toggle(r.id)} />
                  <span className="min-w-0">{corto(shortName(r), 60)}<span className="block text-[11px] text-ink-muted">falta pagar {clp(remaining(r))} de {clp(r.total)}</span></span></label></li>
              ))}
            </ul>
          )}
        </fieldset>
        {f.pagoCon === "sebastian" && solo ? (
          <Frase grande={false}>Sebastián <Segmented label="Cómo pagó" value={f.pagadoA} options={[{ value: "empresa", label: "nos transfirió a nosotros" }, { value: "proveedor", label: "pagó directo al proveedor" }]} onChange={(v) => set({ pagadoA: v })} /></Frase>
        ) : null}
        {varias ? <p className="text-xs text-ink-muted">Con varias filas se paga lo que falta de cada una: el monto es la suma.</p> : null}
      </>
    );
  }
  if (f.tipo === "gasto") {
    return (
      <>
        <Frase>El {fecha} {pagoCon} pagó {monto("Monto con IVA")} de
          <Caja w="w-44"><SelectInput id="r-cat" ariaLabel="Qué fue" value={f.categoria} options={CATEGORIAS} onChange={(c) => set({ categoria: c })} /></Caja>
        </Frase>
        <div className="space-y-1"><label htmlFor="r-det" className="block text-xs font-medium text-ink">Detalle (opcional)</label><TextInput id="r-det" value={f.detalle} placeholder="Ej.: hosting de diciembre" onChange={(v) => set({ detalle: v })} /></div>
      </>
    );
  }
  if (f.tipo === "entrega") return <Frase>El {fecha} Sebastián puso {monto("Monto")} en la cuenta de la empresa</Frase>;
  if (f.tipo === "devolucion") return <Frase>El {fecha} le mandamos {monto("Monto")} a Sebastián</Frase>;
  if (f.tipo === "adelanto") return <Frase>El {fecha} Tatiana sacó {monto("Monto")} del banco, a cuenta de su mitad</Frase>;
  const E = impuestosPagables(S);
  return (
    <>
      {f.nota ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">{f.nota}</p> : null}
      <Frase>El {fecha} pagamos {monto("Monto")} de
        <Caja w="w-96"><SelectInput id="r-imp" ariaLabel="Qué se pagó" value={f.impEv} placeholder="elige el F29 o la cuota" invalid={malos.includes("r-imp")} options={E.map((e) => ({ value: e.id, label: `${e.fecha ? e.fecha.split("-").reverse().join("-") : "sin fecha"} · ${corto(e.texto, 52)}` }))}
          onChange={(id) => { const ev = E.find((x) => x.id === id); setF((p) => ({ ...p, impEv: id, monto: p.tocado || !ev?.monto ? p.monto : ev.monto })); }} /></Caja>
      </Frase>
    </>
  );
}
