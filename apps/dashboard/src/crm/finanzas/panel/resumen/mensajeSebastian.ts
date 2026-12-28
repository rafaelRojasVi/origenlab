/** The message «Copiar para Sebastián»: the supplier orders to pay (as the Papeles view words them), the unpaid purchase invoices, and the imports with no day yet as «por confirmar fecha». */
import { textoParaSebastian } from "../papeles/pedidosModelo";
import type { PanelSnapshot } from "../snapshot/types";

const clp = (n: number) => `$${n.toLocaleString("es-CL")}`;

export function mensajeParaSebastian(S: PanelSnapshot): string | null {
  const z = S.pagables;
  const base = textoParaSebastian(S);
  const compras = (z?.items ?? []).filter((i) => i.tipo === "compra");
  const futuros = z?.por_confirmar_fecha ?? [];
  if (!base && !compras.length && !futuros.length) return null;
  return [
    base,
    compras.length ? ["Facturas de compra por pagar (con IVA):", ...compras.map((i) => `• ${i.proveedor ?? "Proveedor"}${i.descripcion ? `, ${i.descripcion}` : ""}: ${clp(i.falta_clp)}`)].join("\n") : null,
    futuros.length ? ["Por confirmar fecha (importación, aún sin día; son estimados):", ...futuros.map((f) => `• ${f.texto}: ${f.minimo ? "mínimo " : "≈ "}${clp(f.monto)} ${f.base}`)].join("\n") : null,
  ].filter(Boolean).join("\n\n");
}
