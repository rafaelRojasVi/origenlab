/** The top of «Mi plata», in the order of the owner's own sheet: what must be paid now, what is coming in, what Sebastián is owed (a number only once every purchase says who paid it). */
import { useState, type ReactNode } from "react";
import { Badge, Button, toast } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceHoy, fetchFinanceVentas } from "../financeApi";
import type { HoyTransfer } from "../financeApi";
import { foreignText, owedForeign, payText } from "../HoyColumns";
import { shortDate } from "../hoyFormat";
import { deudaOf } from "./deudaCalc";
import { casosDe, PagarSheet } from "./PagarSheet";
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

/** One order to pay, as a line that opens its sheet: supplier, for whom, the amount in its own currency. */
function OrderLine({ o, onOpen }: { o: HoyTransfer; onOpen: () => void }) {
  const f = owedForeign(o.parts);
  const cases = new Set(o.parts.map((p) => p.case_id ?? p.order_id)).size;
  return (
    <li>
      <button type="button" onClick={onOpen} className="flex w-full items-center gap-3 rounded-md px-2 py-2 text-left transition-[background-color,transform] duration-150 hover:bg-canvas-sunken active:scale-[0.99] motion-reduce:transition-none">
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5"><b className="truncate font-semibold text-ink">{o.supplier}</b>{o.source === "anotado_a_mano" ? <Badge tone="warn" glyph={false}>Estimado</Badge> : null}{o.held_clp ? <Badge tone="info" glyph={false}>Ya transfirió</Badge> : null}</span>
          <span className="block truncate text-[12px]">{cases > 1 ? `${cases} casos` : o.parts[0]?.label} · pedido el {shortDate(o.ordered_on, 0)}</span>
        </span>
        <span className="shrink-0 text-right tabular-nums text-ink">{f.length ? foreignText(f) : clp(o.amount_clp)}{f.length ? <span className="block text-[12px] text-ink-muted">≈ {clp(o.amount_clp)}</span> : null}</span>
        <span aria-hidden="true" className="text-[16px] text-ink-faint">›</span>
      </button>
    </li>
  );
}

export function MiPlataArriba({ data, onChanged }: { data: MiPlata; onChanged?: () => void }) {
  const [hoy, reloadHoy] = useResource(fetchFinanceHoy);
  const h = hoy.kind === "ready" ? hoy.data : null;
  const [ventas] = useResource(fetchFinanceVentas);
  const fichas = ventas.kind === "ready" ? ventas.data.items : null;
  const porCobrar = fichas ? fichas.reduce((a, v) => a + (v.por_cobrar ?? 0), 0) : null;
  const orders = h?.sebastian.transferir ?? [];
  const [openId, setOpenId] = useState<string | null>(null);
  const open = orders.find((o) => o.id === openId) ?? null;  // paid and gone after a reload: the sheet closes by itself
  const ask = orders.filter((o) => !o.held_clp);  // what he already sent is not asked for again
  const vuelve = fichas ? casosDe(ask.flatMap((o) => o.parts), fichas).total : null;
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
            <p>Pedidos a proveedores sin pagar, con IVA. Los pesos de moneda extranjera son estimados. Toca uno para ver sus papeles, a quién pagar y cuánto vuelve.</p>
            <ul className="-mx-2">{orders.map((o) => <OrderLine key={o.id} o={o} onOpen={() => setOpenId(o.id)} />)}</ul>
            <Button disabled={!ask.length} onClick={() => { void navigator.clipboard?.writeText(payText(ask, ask.reduce((a, o) => a + o.amount_clp, 0),  // the sum of the lines listed, never more
              { nosotros: h!.sebastian.nosotros ?? null, ...(vuelve ? { vuelve: { total: vuelve.venta, cobrado: vuelve.cobrado } } : {}) })).then(() => toast("Copiado: pégalo en WhatsApp", "good"), () => toast("No se pudo copiar", "bad")); }}>Copiar para Sebastián</Button>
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
    {open && h ? <PagarSheet item={open} ventas={fichas} nosotros={h.sebastian.nosotros ?? null} today={h.today} onClose={() => setOpenId(null)}
      onDone={() => { reloadHoy(); onChanged?.(); }} /> : null}
    </>
  );
}
