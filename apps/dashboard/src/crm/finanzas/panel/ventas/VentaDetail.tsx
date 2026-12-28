/**
 * One sale opened in a drawer with its own address (`#/finanzas-nuevo/ventas/<caso_id>`), like the current sale page: how the profit is
 * calculated, collections and the split of the next payment, the financing (factoring), what is missing, the papers, and the actions that
 * open the registrar already pointed at this sale. While the registrar is open the detail steps aside (one dialog at a time).
 */
import { Drawer, fmtDate } from "../../../ui";
import { usePanel } from "../shell/store";
import { AbrirRegistrar } from "./bits";
import { CalculoBlock } from "./CalculoBlock";
import { CobrosBlock } from "./CobrosBlock";
import { FaltaBlock, PapelesBlock } from "./FaltaPapelesBlocks";
import { FinanciamientoBlock } from "./FinanciamientoBlock";
import { TERMS, type VentaVM } from "./ventasView";

export function VentaDetail({ m, onClose }: { m: VentaVM; onClose: () => void }) {
  const { registrar, registrarAbrir } = usePanel();
  const { v } = m;
  return (
    <Drawer
      open={registrar === null}
      onClose={onClose}
      width="wide"
      title={`${m.nombre.texto} · cotización ${v.cotizacion ?? "sin número"}`}
      subtitle={`${v.ganada_el ? `Ganada el ${fmtDate(v.ganada_el)}. ` : ""}Condición de cobro: ${TERMS[v.condiciones_pago ?? ""] ?? "sin dato"}. ${v.estado_texto}`}
      actions={
        <div className="flex flex-wrap gap-1">
          <AbrirRegistrar etiqueta="Registrar pago a proveedor" preset={{ tipo: "pago_proveedor", ventaId: v.caso_id }} abrir={registrarAbrir} />
          <AbrirRegistrar etiqueta="Registrar gasto de esta venta" preset={{ tipo: "gasto", ventaId: v.caso_id }} abrir={registrarAbrir} />
        </div>
      }
    >
      <CalculoBlock m={m} />
      <CobrosBlock m={m} />
      <FinanciamientoBlock m={m} />
      <FaltaBlock m={m} />
      <PapelesBlock m={m} />
    </Drawer>
  );
}
