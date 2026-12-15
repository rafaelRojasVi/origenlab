/** The top of «Mi plata», in the order of the owner's own sheet: what must be paid now, what is coming in, what Sebastián is owed (a number only once every purchase says who paid it). */
import type { ReactNode } from "react";
import { Button, toast } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceVentas } from "../financeApi";
import { payText } from "../HoyColumns";
import { shortDate } from "../hoyFormat";
import { deudaOf } from "./deudaCalc";
import type { MiPlata } from "./plataApi";
import { clp } from "./plataCalc";

const link = "font-medium text-accent underline underline-offset-2";
const go = (hash: string) => { window.location.hash = hash; };

function Block({ title, big, tone, children }: { title: string; big: string; tone?: "bad" | "muted"; children: ReactNode }) {
  return (
    <section aria-label={title} className="rounded-lg border border-line bg-canvas-raised px-5 py-4">
      <h3 className="text-[13px] font-semibold text-ink-muted">{title}</h3>
      <p className={`mt-0.5 font-bold leading-tight tabular-nums ${tone === "muted" ? "text-[18px] text-ink" : `text-[28px] ${tone === "bad" ? "text-bad" : "text-ink"}`}`}>{big}</p>
      <div className="mt-2 space-y-1.5 text-[13px] text-ink-muted">{children}</div>
    </section>
  );
}

export function MiPlataArriba({ data }: { data: MiPlata }) {
  const [hoy] = useResource(fetchFinanceHoy);
  const h = hoy.kind === "ready" ? hoy.data : null;
  const [ventas] = useResource(fetchFinanceVentas);
  const porCobrar = ventas.kind === "ready" ? ventas.data.items.reduce((a, v) => a + (v.por_cobrar ?? 0), 0) : null;
  const orders = h?.sebastian.transferir ?? [];
  const lines = h && orders.length ? payText(orders, h.sebastian.transferir_total).split("\n").slice(1, -1) : [];
  const facturas = h?.tatiana.le_deben.filter((x) => x.kind === "factura") ?? [];  // anticipos esperados no son facturas
  const d = deudaOf(data.falta_entregar);
  // A few pesos between an order and its invoice are not «falta decir quién pagó»: under $1.000 the figure is shown.
  const sinDatoRaw = d.parts.find((p) => p.key === "sin_respaldo")?.amount ?? 0;
  const sinDato = sinDatoRaw < 1000 ? 0 : sinDatoRaw;
  const debt = d.probado ?? d.fallback;
  return (
    <>
    {data.desde ? <p className="mt-3 text-[13px] text-ink-muted">Cuentas desde el {shortDate(data.desde, 0)}</p> : null}
    <div className="mt-3 grid items-start gap-3 lg:grid-cols-3">
      <Block title="Hay que pagar ahora" big={h ? (orders.length ? `≈ ${clp(h.sebastian.transferir_total)}` : "Nada") : "…"}>
        {orders.length ? (
          <>
            <p>Pedidos a proveedores sin pagar, con IVA. Los pesos de moneda extranjera son estimados.</p>
            <ul className="tabular-nums text-ink">{lines.map((l) => <li key={l}>{l}</li>)}</ul>
            <Button onClick={() => { void navigator.clipboard?.writeText(payText(orders, h!.sebastian.transferir_total)).then(() => toast("Copiado: pégalo en WhatsApp", "good"), () => toast("No se pudo copiar", "bad")); }}>Copiar para Sebastián</Button>
          </>
        ) : <p>{h ? "Ningún pedido al proveedor está sin pagar." : "Cargando…"}</p>}
      </Block>
      <Block title="Va a entrar" big={porCobrar !== null ? clp(porCobrar) : "…"}>
        <p>Lo que falta cobrar de las ventas ganadas, con IVA.{h ? ` Ya facturado: ${clp(facturas.reduce((a, x) => a + x.amount_clp, 0))} (${facturas.length} ${facturas.length === 1 ? "factura" : "facturas"}).` : ""} <button type="button" className={link} onClick={() => go("#/finanzas/casos")}>Ver las ventas</button></p>
      </Block>
      {sinDato > 0 ? (
        <Block title="Lo que se le debe a Sebastián" big="No se puede calcular todavía" tone="muted">
          <p>Falta decir quién pagó <b className="tabular-nums text-ink">{clp(sinDato)}</b> en compras.</p>
          <Button variant="primary" onClick={() => go("#/finanzas/gastos?ver=paga_falta")}>Asignar las compras sin dato</Button>
          {d.siTodoFueraSuyo !== null ? <p>Entre {clp(debt)} y {clp(d.siTodoFueraSuyo)}, según quién las pagó.</p> : null}
        </Block>
      ) : (
        <Block title="Lo que se le debe a Sebastián" big={clp(debt)} tone={debt < 0 ? "bad" : undefined}>
          <p>{debt < 0 ? "Negativo: los gastos de la empresa superan la ganancia cobrada. No es plata que él deba." : "Su capital más su mitad de la ganancia, menos lo que ya le volvió."}</p>
        </Block>
      )}
    </div>
    </>
  );
}
