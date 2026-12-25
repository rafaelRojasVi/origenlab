/**
 * Usage: `<Monto clp={S.ventas[0].venta.neto} base="neto" />` → «$ 1.000.000 neto»;
 * `<Monto clp={n} estimado base="con_iva" />` → «≈ $ 1.000.000 con IVA»; `clp={null}` → «sin dato».
 * `contar` makes a changed number count up (450 ms). Every amount on screen goes through here
 * (the dashboard's own `clp`), never a raw number.
 */
import { clp } from "../../nueva/plataCalc";
import { useCountUp } from "./useCountUp";

export type MontoBase = "neto" | "con_iva";
const BASE_TEXT: Record<MontoBase, string> = { neto: "neto", con_iva: "con IVA" };

export function moneyText(n: number | null, opts: { estimado?: boolean; base?: MontoBase } = {}): string {
  if (n === null) return "sin dato";
  return `${opts.estimado ? "≈ " : ""}${clp(n)}${opts.base ? ` ${BASE_TEXT[opts.base]}` : ""}`;
}

export function Monto({ clp: n, estimado = false, base, contar = false, className = "" }: { clp: number | null; estimado?: boolean; base?: MontoBase; contar?: boolean; className?: string }) {
  const shown = useCountUp(n ?? 0);
  return <span className={`tabular-nums ${className}`}>{moneyText(n === null ? null : contar ? shown : n, { estimado, base })}</span>;
}
