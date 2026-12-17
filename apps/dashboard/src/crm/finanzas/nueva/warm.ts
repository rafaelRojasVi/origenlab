import { fetchPipeline } from "../../crmApi";
import { fetchInvoices } from "../../pagos/invoiceApi";
import { usePrefetch } from "../../useResource";
import { fetchFinanceCalendario, fetchFinanceHoy, fetchFinanceIva, fetchFinanceOcs, fetchFinancePronostico, fetchFinanceVentas } from "../financeApi";
import { fetchCompras, fetchVentaInvoices } from "./facturasApi";
import { fetchGastos } from "./gastosApi";
import { fetchMiPlata } from "./plataApi";
import type { NuevaTab } from "./NuevaHeader";

/** The page code of each tab: the same dynamic imports CrmApp lazy-loads, so the browser already has the chunk when the tab is opened. */
const CODE: Record<NuevaTab, () => Promise<null>> = {
  plata: () => import("./MiPlataPage").then(() => null),
  gastos: () => import("./GastosPage").then(() => null),
  ventas: () => import("./VentasPage").then(() => null),
  facturas: () => import("./FacturasPage").then(() => null),
  impuestos: () => import("./ImpuestosPage").then(() => null),
  calendario: () => import("./CalendarioPage").then(() => null),
};

/** The main reads of each tab (module-level loaders: the page memory is keyed by them). */
const READS: Record<NuevaTab, Array<() => Promise<unknown>>> = {
  plata: [fetchMiPlata, fetchFinanceHoy],
  gastos: [fetchGastos],
  ventas: [fetchFinanceOcs, fetchFinanceVentas, fetchVentaInvoices],
  facturas: [fetchInvoices, fetchPipeline, fetchVentaInvoices, fetchCompras],
  impuestos: [fetchFinanceIva, fetchGastos],
  calendario: [fetchFinanceCalendario, fetchFinancePronostico, fetchFinanceHoy],
};

/** Once this tab has had a moment to paint: the other tabs' reads, one at a time, when idle (see `usePrefetch`). */
export function useWarmOtherTabs(active: NuevaTab): void {
  const others = (Object.keys(READS) as NuevaTab[]).filter((t) => t !== active);
  usePrefetch([...others.map((t) => CODE[t]), ...new Set(others.flatMap((t) => READS[t]))], true);
}
