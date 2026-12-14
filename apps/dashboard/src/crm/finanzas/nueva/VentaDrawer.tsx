/** A sale opened in the new Finanzas: what was sold, every cost line (real or estimated), collected, profit, and what is missing with where to fix it. */
import type { ReactNode } from "react";
import type { CrmSection } from "../../crmRoute";
import { Badge, Drawer, fmtDate, ResourceGate, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceVenta, type VentaCostLine, type VentaFicha } from "../financeApi";
import { clientName } from "./gastosCalc";
import { clp } from "./plataCalc";
import { faltasOf } from "./ventaFalta";

const KIND: Record<string, string> = { pedido: "pedido al proveedor", compra: "factura de compra", flete: "flete", din: "aduana", est_producto: "producto", est_import: "importación", factoring: "factoring" };
const isEst = (l: VentaCostLine) => l.kind === "est_producto" || l.kind === "est_import";

const Row = ({ label, value, note, strong }: { label: ReactNode; value: ReactNode; note?: ReactNode; strong?: boolean }) => (
  <li className="flex flex-wrap items-baseline justify-between gap-x-3 py-1"><span className={`min-w-0 ${strong ? "font-semibold text-ink" : "text-ink"}`}>{label}{note ? <span className="block text-[11px] text-ink-muted">{note}</span> : null}</span><span className={`tabular-nums ${strong ? "font-bold" : ""}`}>{value}</span></li>
);

function Ficha({ f, navigate }: { f: VentaFicha; navigate: (s: CrmSection, id?: string | null) => void }) {
  const faltas = faltasOf(f.warnings, f.cost.kind);
  const final = f.cost.kind === "real" && f.por_cobrar !== null && f.por_cobrar <= 0;
  return (
    <>
      <section aria-label="La plata de esta venta">
        <h3 className="mb-1 text-[13px] font-bold text-ink">La plata de esta venta</h3>
        <ul className="divide-y divide-line text-[13px]">
          <Row label="Vendido, neto" value={f.sale ? clp(f.sale.neto) : "sin dato"} note={f.sale ? `con IVA ${clp(f.sale.total)} (IVA ${clp(f.sale.iva)})` : undefined} />
          {f.cost.lines.map((l, i) => (
            <Row key={i} label={<>{l.source ?? l.supplier} {isEst(l) ? <Badge tone="warn">estimado</Badge> : <Badge tone="good">real</Badge>}</>}
              note={`${KIND[l.kind ?? ""] ?? "costo"}${l.paid_on ? ` · pagado ${fmtDate(l.paid_on)}` : ""}${l.kind === "factoring" ? " · sin IVA, no salió de tu bolsillo" : " · neto"}`} value={`− ${clp(l.neto)}`} />
          ))}
          {f.cost.lines.length === 0 ? <Row label="Costo" value={<Badge tone="bad">falta</Badge>} note="Sin pedido ni estimado." /> : null}
          <Row label={`Reserva de renta`} value={`− ${clp(f.renta.reserva)}`} />
          <Row strong label={`Ganancia ${final ? "final" : "estimada"}`} value={f.ganancia_real === null ? "no se puede calcular" : clp(f.ganancia_real)} note={final ? "El costo es real y el cliente pagó todo." : "Puede cambiar: aún hay costo estimado o falta cobrar."} />
        </ul>
        <p className="mt-2 text-[12px] text-ink-muted">Cobrado <b className="tabular-nums text-ink">{clp(f.cobrado)}</b> con IVA{f.por_cobrar !== null ? <> · por cobrar <b className="tabular-nums text-ink">{clp(Math.max(0, f.por_cobrar))}</b></> : null}. El IVA de la venta ({clp(f.sale?.iva ?? 0)}) no es ganancia: va al SII.</p>
      </section>
      <section aria-label="Qué falta" className="mt-4">
        <h3 className="mb-1 text-[13px] font-bold text-ink">Qué falta</h3>
        {faltas.length === 0 ? <p className="text-[13px] text-ink-muted">Nada: el costo es real y está al día.</p> : (
          <ul className="space-y-2">
            {faltas.map((x) => (
              <li key={x.text} className="rounded-md border border-warn/40 bg-warn-bg/40 px-3 py-2 text-[13px]">
                <p className="font-semibold text-warn">{x.text}</p>
                {x.fix ? <p className="text-[12px] text-ink-muted">{x.fix}</p> : null}
                {x.go ? <button type="button" onClick={() => navigate(x.go === "gastos" ? "fin-gastos" : "fin-facturas")} className="mt-1 text-[12px] font-medium text-accent underline underline-offset-2">{x.go === "gastos" ? "Ir a Gastos" : "Ir a Facturas"}</button> : null}
              </li>
            ))}
          </ul>
        )}
      </section>
      {f.distributed_on ? <p className="mt-3 text-[12px] text-ink-muted">Ganancia repartida el {fmtDate(f.distributed_on)}.</p> : null}
    </>
  );
}

export function VentaDrawer({ id, navigate, onClose }: { id: string; navigate: (s: CrmSection, id?: string | null) => void; onClose: () => void }) {
  const [state, reload] = useResource(() => fetchFinanceVenta(id), [id]);
  const f = state.kind === "ready" ? state.data : null;
  return (
    <Drawer open onClose={onClose} width="wide" title={f ? clientName({ org_name: f.org_name }) : "Venta"} subtitle={f ? `${f.title}${f.closed_on ? ` · ganada ${fmtDate(f.closed_on)}` : ""}` : undefined}>
      <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={6} />} errorTitle="No se pudo cargar la venta">{(d) => <Ficha f={d} navigate={navigate} />}</ResourceGate>
    </Drawer>
  );
}
