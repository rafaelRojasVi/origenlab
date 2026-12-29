/**
 * «Hay que pagar ahora»: what can be paid to a supplier now (`pagables`, the SAME list the Registrar's «Pago a proveedor» offers), each order with its
 * original currency and its pesos, the total, «Copiar para Sebastián» (the message he pays from, with the imports that have no day as «por confirmar fecha»)
 * and the door to every supplier's payment details. It always shows the door: with nothing unpaid it says so and keeps «ver datos de pago de los proveedores».
 */
import { useState } from "react";
import { Badge, Button, Drawer, toast } from "../../../ui";
import { foreignText, owedForeign, supplierOf } from "../../HoyColumns";
import { plural } from "../../hoyFormat";
import { PayeeSheet } from "../../nueva/PagarSheet";
import { Monto } from "../kit/Monto";
import { HojaPagar, pagarStore } from "../pedidos/Hojas";
import { usePanel } from "../shell/store";
import { mensajeParaSebastian } from "./mensajeSebastian";

type Quien = { clave: string; nombre: string; payee: { id: string; details: string; version: number } | null };

export function PorPagar() {
  const p = usePanel();
  const { S } = p;
  const { transferir, nosotros } = S.pedidos.por_pagar;
  const z = S.pagables;
  const compras = (z?.items ?? []).filter((i) => i.tipo === "compra");
  const n = z ? z.n : transferir.length;
  const total = z ? z.total_con_iva : S.pedidos.por_pagar.total;
  const [abierto, setAbierto] = useState<string | null>(null);
  const [puerta, setPuerta] = useState(false);
  const [datos, setDatos] = useState<Quien | null>(null);
  const item = transferir.find((t) => t.id === abierto) ?? null;
  const texto = mensajeParaSebastian(S);
  const quienes: Quien[] = [{ clave: "nosotros", nombre: "Nosotros (donde Sebastián nos transfiere)", payee: z?.datos_de_pago.nosotros ?? nosotros ?? null },
    ...(z?.datos_de_pago.proveedores ?? []).map((q) => ({ clave: q.supplier_key, nombre: q.proveedor, payee: q.payee }))];
  const copiar = () => {
    if (!texto) return;
    void navigator.clipboard?.writeText(texto).then(() => toast("Copiado: pégalo en WhatsApp", "good"), () => toast("No se pudo copiar", "bad"));
  };
  return (
    <section aria-labelledby="rs-pagar" className="mt-3 rounded-lg border border-line bg-canvas-raised p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id="rs-pagar" className="text-[13px] font-bold text-ink">Hay que pagar ahora</h3>
        <span className="text-xs text-ink-muted">{n ? <>{plural(n, "pago a proveedor", "pagos a proveedores")} · <Monto clp={total} estimado base="con_iva" /></> : "Nada por pagar hoy a proveedores."}</span>
      </div>
      {compras.length ? <p className="mt-1 text-[12px] text-ink-muted">Las facturas de compra de esta lista llegaron al SII y nadie anotó su pago. Si ya se pagaron, usa «Anotar el pago» y salen de aquí.</p> : null}
      {n ? (
        <ul className="mt-2 divide-y divide-line text-[13px]">
          {transferir.map((t) => {
            const ext = foreignText(owedForeign(t.parts));
            return (
              <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
                <button type="button" onClick={() => setAbierto(t.id)} className="min-w-0 flex-1 rounded text-left hover:underline focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600" aria-label={`Abrir el pedido a ${supplierOf(t.supplier)}`}>
                  <b className="font-semibold text-ink">{supplierOf(t.supplier)}</b>
                  <small className="ml-2 text-[11px] text-ink-muted">{t.overdue_days > 0 ? `sin pagar hace ${plural(t.overdue_days, "día", "días")}` : "pedido reciente"}{t.sin_venta ? " · venta sin identificar" : ""}</small>
                </button>
                {t.held_clp ? <Badge tone="info">Sebastián ya transfirió</Badge> : null}
                <span className="shrink-0 tabular-nums text-ink">{ext ? <>{ext} <span className="text-ink-muted">(<Monto clp={t.amount_clp} estimado />)</span></> : <Monto clp={t.amount_clp} base="con_iva" />}</span>
              </li>
            );
          })}
          {compras.map((c) => (
            <li key={c.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1.5">
              <span className="min-w-0 flex-1"><b className="font-semibold text-ink">{c.proveedor ?? "Proveedor"}</b><small className="ml-2 text-[11px] text-ink-muted">factura de compra{c.fecha ? ` del ${c.fecha.split("-").reverse().join("-")}` : ""}{c.descripcion ? ` · ${c.descripcion}` : ""}{c.cliente_corto ? ` · venta de ${c.cliente_corto}` : ""} · sin pago anotado</small></span>
              <Button variant="quiet" onClick={() => p.registrarAbrir({ tipo: "pago_proveedor" })}>Anotar el pago</Button>
              <span className="shrink-0 tabular-nums text-ink"><Monto clp={c.falta_clp} base="con_iva" /></span>
            </li>
          ))}
        </ul>
      ) : null}
      {z?.por_confirmar_fecha.length ? (
        <p className="mt-2 text-[12px] text-ink-muted">Además, Sebastián tendrá que poner <b className="text-ink"><Monto clp={z.por_confirmar_fecha_total} estimado /></b> de importación (flete, aduana, IVA) que aún <b className="text-ink">no tiene fecha</b>; va en el mensaje como «por confirmar fecha».</p>
      ) : null}
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <Button variant="primary" disabled={!texto} onClick={copiar}>Copiar para Sebastián</Button>
        <Button variant="secondary" onClick={() => setPuerta(true)}>{n ? "Datos de pago de los proveedores" : "Nada por pagar hoy · ver datos de pago de los proveedores"}</Button>
      </div>
      {n ? <p className="mt-1 text-[11px] text-ink-faint">Con IVA. Los pesos de moneda extranjera son ≈ estimados con el último dólar guardado. El mensaje lleva los pagos, el total, nuestros datos, los de cada proveedor y lo que vuelve de las ventas.</p> : null}
      {item ? <HojaPagar item={item} onClose={() => setAbierto(null)} /> : null}
      {puerta ? (
        <Drawer open onClose={() => setPuerta(false)} title="Datos de pago" subtitle="Dónde se paga a cada proveedor y dónde nos transfiere Sebastián. Se escriben una vez.">
          <ul className="divide-y divide-line text-[13px]">
            {quienes.map((q) => (
              <li key={q.clave} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2">
                <span className="min-w-0 flex-1"><b className="font-semibold text-ink">{q.nombre}</b><small className="block truncate text-[11px] text-ink-muted">{q.payee ? q.payee.details.replace(/\s+/g, " ") : "faltan los datos"}</small></span>
                <Button variant="quiet" onClick={() => setDatos(q)}>{q.payee ? "Cambiar" : "Escribir"}</Button>
              </li>
            ))}
          </ul>
        </Drawer>
      ) : null}
      {datos ? <PayeeSheet supplierKey={datos.clave} payee={datos.payee} title={datos.clave === "nosotros" ? "Nuestros datos de pago" : `Datos de pago de ${datos.nombre}`} label={datos.clave === "nosotros" ? "Dónde nos transfiere Sebastián" : `Dónde se le paga a ${datos.nombre}`} saved="Datos de pago guardados" nombre={datos.clave === "nosotros" ? "nosotros" : datos.nombre}
        store={pagarStore(p, null, () => setDatos(null))} onClose={() => setDatos(null)} onDone={() => setDatos(null)} /> : null}
    </section>
  );
}
