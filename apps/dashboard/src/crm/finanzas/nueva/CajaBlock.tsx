/** «Caja» at the top of «Mi plata»: what came in, what went out and the running balance since a day. The list is built by the API from what is registered. */
import { useState } from "react";
import { useResource } from "../../useResource";
import { fetchCaja, type CajaItem } from "./plataApi";
import { clp } from "./plataCalc";

// shortcut: per-browser, move to the database when two people need the same opening balance
const KEY = "origenlab.caja";
const firstOfMonth = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-01`; };
function stored(fallback: string): { desde: string; saldo: number } {
  try { const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as { desde?: string; saldo?: number }; return { desde: s.desde || fallback, saldo: Number(s.saldo) || 0 }; } catch { return { desde: fallback, saldo: 0 }; }
}
const MONTHS = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];
const day = (iso: string) => `${iso.slice(8, 10)}-${MONTHS[Number(iso.slice(5, 7)) - 1]}`;
const n = (v: number) => (v ? v.toLocaleString("es-CL") : "");
const input = "rounded-md border border-line bg-canvas px-2 py-1 text-[13px] text-ink";

/** Where a row's sheet lives: the same pages the Registro links to. */
const hrefOf = (l: NonNullable<CajaItem["link"]>): string | null =>
  ["supplier_order", "expense", "purchase_document"].includes(l.kind) ? `#/finanzas/gastos/${l.id}` : l.kind === "invoice" ? "#/finanzas/facturas" : l.kind === "case" ? `#/finanzas/casos/${l.id}` : null;

/** `inicio`: the day the accounts start (from «Mi plata»), where «Desde» begins when this browser has not stored one. */
export function CajaBlock({ inicio }: { inicio?: string | null }) {
  const [{ desde, saldo }, setPrefs] = useState(() => stored(inicio || firstOfMonth()));
  const save = (next: { desde: string; saldo: number }) => { setPrefs(next); try { localStorage.setItem(KEY, JSON.stringify(next)); } catch { /* private mode: it just is not remembered */ } };
  const [state] = useResource(() => fetchCaja(desde, saldo), [desde, saldo]);
  const data = state.kind === "ready" ? state.data : null;
  return (
    <section aria-label="Caja" className="mt-3 rounded-lg border border-line bg-canvas-raised px-4 py-4 sm:px-5">
      <div className="flex flex-wrap items-end gap-x-4 gap-y-2">
        <h3 className="text-[15px] font-bold text-ink">Caja</h3>
        <label className="text-[12px] text-ink-muted">Desde <input type="date" className={input} value={desde} onChange={(e) => e.target.value && save({ desde: e.target.value, saldo })} /></label>
        <label className="text-[12px] text-ink-muted">Saldo al empezar <input type="number" inputMode="numeric" className={`${input} w-28`} value={saldo || ""} placeholder="0" onChange={(e) => save({ desde, saldo: Math.round(Number(e.target.value)) || 0 })} /></label>
        <span className="flex-1" />
        <p className="text-right"><span className="text-[13px] font-semibold text-ink-muted">Saldo según lo registrado </span><b className={`text-[28px] leading-tight tabular-nums ${data && data.saldo < 0 ? "text-bad" : "text-ink"}`}>{data ? clp(data.saldo) : "…"}</b></p>
      </div>
      {state.kind === "error" || state.kind === "unavailable" || state.kind === "permission" ? <p role="alert" className="mt-3 text-[13px] text-bad">No se pudo cargar la caja.</p> : null}
      {data ? (data.items.length === 0 ? <p className="mt-3 text-[13px] text-ink-muted">Sin movimientos desde esa fecha.</p> : (
        <details className="mt-3">
          <summary className="cursor-pointer text-[13px] font-semibold text-ink">Ver los movimientos <span className="font-normal text-ink-muted">({data.items.length})</span></summary>
        <table className="mt-2 w-full table-fixed text-[11px] tabular-nums sm:text-[13px]">
          <thead><tr className="text-left text-ink-muted">
            <th className="w-11 py-1 font-semibold sm:w-16">Fecha</th><th className="py-1 font-semibold">Qué</th>
            <th className="w-16 py-1 text-right font-semibold sm:w-24">Entra</th><th className="w-16 py-1 text-right font-semibold sm:w-24">Sale</th><th className="w-16 py-1 text-right font-semibold sm:w-28">Saldo</th>
          </tr></thead>
          <tbody>{data.items.map((it, i) => {
            const href = it.link ? hrefOf(it.link) : null;
            return (
              <tr key={i} className="border-t border-line align-top">
                <td className="py-1.5 text-ink-muted">{day(it.date)}</td>
                <td className="break-words py-1.5 pr-2 text-ink">{href ? <a href={href} className="underline underline-offset-2">{it.label}</a> : it.label}
                  {it.fecha_estimada ? <span className="block text-[11px] text-ink-faint">fecha de la factura</span> : null}</td>
                <td className="py-1.5 text-right text-ink">{n(it.entra)}</td><td className="py-1.5 text-right text-ink">{n(it.sale)}</td>
                <td className={`py-1.5 text-right font-semibold ${it.saldo < 0 ? "text-bad" : "text-ink"}`}>{it.saldo.toLocaleString("es-CL")}</td>
              </tr>);
          })}</tbody>
        </table>
        </details>)) : null}
      {data ? <p className="mt-3 text-[13px] text-ink-muted">Falta para pagar lo pendiente (pedidos sin pagar): <b className="tabular-nums text-ink">{clp(data.falta)}</b></p> : null}
    </section>
  );
}
