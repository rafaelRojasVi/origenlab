/** Step 2 of «Registrar»: the fields of each kind, written as one sentence (the person fills in the blanks). */
import type { ReactNode } from "react";
import { Segmented, SelectInput, TextInput } from "../../../ui";
import { DayInput } from "../../nueva/DayInput";
import { clp } from "../../nueva/plataCalc";
import type { PanelSnapshot, Socio } from "../snapshot/types";
import { MontoInput } from "./MontoInput";
import { cedibles, CONCEPTOS, elegirVenta, eventosImpuesto, facturasPagables, proveedoresDe, ventasAbiertas, type Form } from "./modelo";

const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
const Caja = ({ w, children }: { w: string; children: ReactNode }) => <span className={`inline-block max-w-full ${w}`}>{children}</span>;
const Frase = ({ children, grande = true }: { children: ReactNode; grande?: boolean }) => <div className={`flex flex-wrap items-center gap-x-2 gap-y-2 text-ink ${grande ? "text-[15px]" : "text-[13px]"}`}>{children}</div>;
const QUIEN: Array<{ value: Socio; label: string }> = [{ value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }];

export function Campos({ S, f, setF, malos }: { S: PanelSnapshot; f: Form; setF: (g: (p: Form) => Form) => void; malos: string[] }) {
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
            <Caja w="w-72"><SelectInput id="r-factura" ariaLabel="Factura" value={f.factura} onChange={(folio) => { const fx = facturasPagables(venta).find((x) => String(x.folio) === folio); setF((p) => ({ ...p, factura: folio, nota: undefined, monto: p.tocado ? p.monto : fx ? Math.min(fx.saldo, venta.por_cobrar_con_iva) : venta.por_cobrar_con_iva })); }}
              options={[...facturasPagables(venta).map((x) => ({ value: String(x.folio), label: `la factura ${x.folio} (saldo ${clp(x.saldo)})` })), { value: "", label: "un cobro aún sin factura (anticipo o saldo)" }]} /></Caja>
          </Frase>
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
            onChange={(val) => { const [id, folio] = val.split("|"); const c = L.find((x) => x.v.caso_id === id && String(x.folio) === folio); const d = S.financiamientos.totales; setF((p) => ({ ...p, nota: undefined, ventaId: id, factura: folio, monto: p.tocado || !c ? p.monto : Math.round(c.sal * (1 - (d.cedido ? d.descuento_perdido / d.cedido : 0))) })); }} /></Caja>
          a la financiera y nos depositaron {monto("Monto depositado")}
        </Frase>
      </>
    );
  }
  if (f.tipo === "pago_proveedor") {
    return (
      <Frase>El {fecha} {pagoCon} pagó {monto("Monto con IVA")} a
        <Caja w="w-48"><input id="r-prov" list="r-provs" aria-label="Proveedor" autoComplete="off" placeholder="proveedor" value={f.proveedor} aria-invalid={malos.includes("r-prov") || undefined} onChange={(e) => set({ proveedor: e.target.value })}
          className="w-full min-w-0 rounded-md border border-line bg-canvas-raised px-2.5 py-2 text-xs text-ink focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600" /></Caja>
        <datalist id="r-provs">{proveedoresDe(S).map((p) => <option key={p} value={p} />)}</datalist>
        por la venta
        <Caja w="w-56"><SelectInput id="r-venta" ariaLabel="Venta (opcional)" value={f.ventaId} placeholder="ninguna en especial" options={S.ventas.map((v) => ({ value: v.caso_id, label: `${corto(v.cliente, 28)}${v.cotizacion ? ` · ${v.cotizacion}` : ""}` }))} onChange={(id) => setF((p) => elegirVenta(S, p, S.ventas.find((v) => v.caso_id === id) ?? null))} /></Caja>
      </Frase>
    );
  }
  if (f.tipo === "gasto") {
    return (
      <>
        <Frase>El {fecha} {pagoCon} pagó {monto("Monto con IVA")} de</Frase>
        <Segmented label="Qué fue" value={f.concepto} options={CONCEPTOS.map((c) => ({ value: c, label: c }))} onChange={(c) => set({ concepto: c })} />
        <Frase grande={false}>¿Tiene factura con IVA? <Segmented label="¿Tiene factura con IVA?" value={f.iva} options={[{ value: "si", label: "Con factura" }, { value: "no", label: "Sin factura" }]} onChange={(v) => set({ iva: v })} /></Frase>
        <div className="space-y-1"><label htmlFor="r-det" className="block text-xs font-medium text-ink">Detalle (opcional)</label><TextInput id="r-det" value={f.detalle} placeholder="Ej.: hosting de diciembre" onChange={(v) => set({ detalle: v })} /></div>
      </>
    );
  }
  if (f.tipo === "entrega") return <Frase>El {fecha} Sebastián puso {monto("Monto")} en la cuenta de la empresa</Frase>;
  if (f.tipo === "devolucion") return <Frase>El {fecha} le mandamos {monto("Monto")} a Sebastián</Frase>;
  if (f.tipo === "adelanto") return <Frase>El {fecha} Tatiana sacó {monto("Monto")} del banco, a cuenta de su mitad</Frase>;
  const E = eventosImpuesto(S);
  return (
    <>
      {f.impLabel ? <p className="rounded-md bg-canvas-sunken px-3 py-2 text-[13px] text-ink">Ese vencimiento no está en el calendario: se anota como «{f.impLabel}».</p> : null}
      <Frase>El {fecha} pagamos {monto("Monto")} de
        <Caja w="w-72"><SelectInput id="r-imp" ariaLabel="Qué impuesto" value={f.impEv} options={[...E.map((e) => ({ value: e.id, label: `${e.fecha ? e.fecha.split("-").reverse().join("-") : "sin fecha"} · ${corto(e.texto.split(":")[0], 40)}` })), { value: "", label: f.impLabel ?? "otro impuesto" }]}
          onChange={(id) => { const ev = E.find((x) => x.id === id); setF((p) => ({ ...p, impEv: id, impLabel: id ? "" : p.impLabel, monto: p.tocado || !ev?.monto ? p.monto : ev.monto })); }} /></Caja>
      </Frase>
    </>
  );
}
