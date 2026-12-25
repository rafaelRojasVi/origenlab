/**
 * «Facturas financiadas de ventas anteriores al 1 de diciembre»: cessions whose sale is older than the partners' accounts, so the sale has no
 * row in the table. The financing company still waits for the client to pay, and nobody has said whether it did: this is their only place.
 */
import { Button, fmtDate } from "../../../ui";
import { FinTable, type Col } from "../../nueva/FinTable";
import { EstBadge } from "../kit/EstBadge";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { clienteYaPago, diasDesde, diasTexto, financiadasAnteriores } from "./ventasView";
import type { Financiamiento } from "../snapshot/types";

const pequeno = "block whitespace-normal text-[11px] font-normal leading-4 text-ink-muted";
const fecha = (iso: string | null) => (iso ? fmtDate(iso) : "sin fecha");

export function FinanciamientosBlock() {
  const { S, apply } = usePanel();
  const hoy = S.calendario.hoy;
  const its = financiadasAnteriores(S);
  if (!its.length) return null;
  const sum = (f: (i: Financiamiento) => number) => its.reduce((a, i) => a + f(i), 0);
  const cols: Col<Financiamiento>[] = [
    { key: "factura", label: "Factura", cell: (i) => <span className="block whitespace-normal py-1"><b>Factura {i.factura}</b><span className={pequeno}>{i.venta || i.cliente}</span></span>, total: "Total" },
    { key: "cedida", label: "Cedida (con IVA)", align: "right", cell: (i) => <div><Monto clp={i.monto_cedido_con_iva} /><span className={pequeno}>cedida el {fecha(i.cedida_el)}</span></div>, total: <Monto clp={sum((i) => i.monto_cedido_con_iva)} /> },
    { key: "dep", label: "Depositó (con IVA)", align: "right", cell: (i) => <div><Monto clp={i.depositado} /><span className={pequeno}>el {fecha(i.depositado_el)}</span></div>, total: <Monto clp={sum((i) => i.depositado)} /> },
    { key: "desc", label: "Descuento", align: "right", cell: (i) => <div><Monto clp={i.descuento_perdido} /><span className={pequeno}>{String(i.descuento_pct).replace(".", ",")} % · costo de esa venta</span></div>, total: <Monto clp={sum((i) => i.descuento_perdido)} /> },
    { key: "vence", label: "Vence", align: "right", cell: (i) => {
      const d = i.vence_cliente_a_factora ? diasDesde(i.vence_cliente_a_factora, hoy) : null;
      return <div className="whitespace-normal">{fecha(i.vence_cliente_a_factora)}<span className={pequeno} title={i.vence_aviso ?? undefined}>{d === null ? "" : d > 0 ? `hace ${diasTexto(d)}` : `en ${diasTexto(-d)}`}{i.vence_aviso ? " · ver nota" : ""}</span></div>;
    } },
    { key: "estado", label: "¿El cliente pagó?", cell: (i) => {
      const pago = i.cliente_pago_a_la_factora;
      const d = i.vence_cliente_a_factora ? diasDesde(i.vence_cliente_a_factora, hoy) : 0;
      return (
        <span className="block whitespace-normal py-1">
          {pago ? <EstBadge kind="real">el cliente pagó</EstBadge> : <>{d > 0 ? <EstBadge kind="vencido">vencida hace {diasTexto(d)}</EstBadge> : <EstBadge kind="estimado">no sabemos</EstBadge>}<span className={pequeno}>no sabemos si el cliente pagó</span></>}
          <Button variant="quiet" onClick={() => apply(pago ? `Factura ${i.factura}: se quitó «el cliente ya pagó»` : `Factura ${i.factura}: el cliente ya pagó a la financiera`, (s) => clienteYaPago(s, i.factura, pago ? null : { fecha: hoy, monto: i.monto_cedido_con_iva }))}>{pago ? "Quitar «ya pagó»" : "El cliente ya pagó"}</Button>
        </span>
      );
    } },
  ];
  return (
    <section className="mt-8" aria-label="Facturas financiadas de ventas anteriores al 1 de diciembre">
      <h3 className="text-[15px] font-bold text-ink">Facturas financiadas de ventas anteriores al 1 de diciembre</h3>
      <p className="mb-3 mt-1 max-w-[80ch] text-xs text-ink-muted">Estas ventas son de antes de que empezaran las cuentas de los socios (1 dic), así que no tienen fila arriba. Pero la financiera sigue esperando que el cliente pague, y nadie ha dicho si ya lo hizo. Montos con IVA; el descuento es un costo de esa venta.</p>
      <FinTable label="Facturas financiadas de ventas anteriores" cols={cols} rows={its} rowKey={(i) => String(i.factura)} maxHeight="none" empty="Ninguna." />
      <div className="mt-1"><Fuente>{its[0].fuente}</Fuente></div>
    </section>
  );
}
