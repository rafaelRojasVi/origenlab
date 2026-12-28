/**
 * «Hay que pagar ahora»: the supplier orders nobody has paid, next to Sebastián's card — each with its original currency and its pesos,
 * the total, «Copiar para Sebastián» (the message he pays the imports from) and the payment sheet of each order (who it is for, where to pay,
 * «Datos de pago» of the supplier and «nosotros»). The figures come from the panel read (`pedidos.por_pagar`, the same rule as the current Hoy).
 */
import { useState } from "react";
import { Badge, Button, toast } from "../../../ui";
import { foreignText, owedForeign, supplierOf } from "../../HoyColumns";
import { plural } from "../../hoyFormat";
import { PayeeSheet } from "../../nueva/PagarSheet";
import { Monto } from "../kit/Monto";
import { HojaPagar, pagarStore } from "../pedidos/Hojas";
import { textoParaSebastian } from "../papeles/pedidosModelo";
import { usePanel } from "../shell/store";

export function PorPagar() {
  const p = usePanel();
  const { S } = p;
  const { transferir, total, nosotros } = S.pedidos.por_pagar;
  const [abierto, setAbierto] = useState<string | null>(null);
  const [datos, setDatos] = useState<"nosotros" | null>(null);
  const item = transferir.find((t) => t.id === abierto) ?? null;
  const pedir = transferir.filter((t) => !t.held_clp);
  const copiar = () => {
    const t = textoParaSebastian(S);
    if (!t) return;
    void navigator.clipboard?.writeText(t).then(() => toast("Copiado: pégalo en WhatsApp", "good"), () => toast("No se pudo copiar", "bad"));
  };
  return (
    <section aria-labelledby="rs-pagar" className="mt-3 rounded-lg border border-line bg-canvas-raised p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 id="rs-pagar" className="text-[13px] font-bold text-ink">Hay que pagar ahora</h3>
        <span className="text-xs text-ink-muted">{transferir.length ? <>{plural(transferir.length, "pedido sin pagar", "pedidos sin pagar")} · <Monto clp={total} estimado base="con_iva" /></> : "Ningún pedido a proveedor está sin pagar."}</span>
      </div>
      {transferir.length ? (
        <>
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
          </ul>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button variant="primary" disabled={!pedir.length} onClick={copiar}>Copiar para Sebastián</Button>
            <Button variant="secondary" onClick={() => setDatos("nosotros")}>{nosotros ? "Cambiar nuestros datos de pago" : "Escribir nuestros datos de pago"}</Button>
          </div>
          <p className="mt-1 text-[11px] text-ink-faint">Con IVA. Los pesos de moneda extranjera son ≈ estimados con el último dólar guardado. El mensaje lleva los pedidos, el total, nuestros datos, los de cada proveedor y lo que vuelve de las ventas.</p>
        </>
      ) : null}
      {item ? <HojaPagar item={item} onClose={() => setAbierto(null)} /> : null}
      {datos ? <PayeeSheet supplierKey="nosotros" payee={nosotros} title="Nuestros datos de pago" label="Dónde nos transfiere Sebastián" saved="Nuestros datos de pago" nombre="nosotros" store={pagarStore(p, null, () => setDatos(null))} onClose={() => setDatos(null)} onDone={() => setDatos(null)} /> : null}
    </section>
  );
}
