import type { Venta } from "./types";

/** The share of a sale collected, a whole percent 0..100 (`Venta.pct_cobrado` is already a percent). */
export const pctCobrado = (v: Pick<Venta, "pct_cobrado">): number => Math.round(v.pct_cobrado);
