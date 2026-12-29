/**
 * Usage: `<Monto clp={S.ventas[0].venta.neto} base="neto" />` → «$ 1.000.000 neto»;
 * `<Monto clp={n} estimado base="con_iva" />` → «≈ $ 1.000.000 con IVA»; `clp={null}` → «sin dato».
 * `contar` makes a changed number count up (450 ms). Every amount on screen goes through here
 * (the dashboard's own `clp`), never a raw number.
 */
import { clp } from "../../nueva/plataCalc";
import { useCountUp } from "./useCountUp";

/** `iva` / `ppm` name a tax line as the tax («de IVA»), never «con IVA»; `pagado` is a sum paid with no invoice (no IVA to split). */
export type MontoBase = "neto" | "con_iva" | "iva" | "ppm" | "pagado";
const BASE_TEXT: Record<MontoBase, string> = { neto: "neto", con_iva: "con IVA", iva: "de IVA", ppm: "de PPM", pagado: "pagado" };

export function moneyText(n: number | null, opts: { estimado?: boolean; base?: MontoBase } = {}): string {
  if (n === null) return "sin dato";
  return `${opts.estimado ? "≈ " : ""}${clp(n)}${opts.base ? ` ${BASE_TEXT[opts.base]}` : ""}`;
}

export function Monto({ clp: n, estimado = false, base, contar = false, className = "" }: { clp: number | null; estimado?: boolean; base?: MontoBase; contar?: boolean; className?: string }) {
  const shown = useCountUp(n ?? 0);
  return <span className={`tabular-nums ${className}`}>{moneyText(n === null ? null : contar ? shown : n, { estimado, base })}</span>;
}
