/**
 * Row shapes of the Papeles tab: the snapshot's rows plus the few optional fields some rows carry
 * (`no_incluir`, `adjunto`; a freshly marked invoice has `folio: null`).
 * Assigning the snapshot's arrays to these types needs no cast: every extra field is optional.
 */
import type { FacturaVentaFila, Facturas, Pendiente, PanelSnapshot, Venta } from "../snapshot/types";

export type FacturaVenta = FacturaVentaFila & { venta_anterior?: boolean };
export type Compra = Facturas["compras"][number] & { no_incluir?: boolean };
export type PorEmitir = Facturas["por_emitir"][number];
export type VentaFalta = Venta["falta"][number] & { adjunto?: string };
export type PendienteAdjunto = Pendiente & { adjunto?: string };

export type Modo = "venta" | "compra" | "emitir" | "oc" | "pedidos" | "otros" | "faltan" | "importaciones";

export const facturasVenta = (S: PanelSnapshot): FacturaVenta[] => S.facturas.ventas;
export const facturasCompra = (S: PanelSnapshot): Compra[] => S.facturas.compras;
