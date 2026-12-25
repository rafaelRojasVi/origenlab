/**
 * Usage: `<PartnerCard socio="tatiana" titulo="Tatiana · queda hoy" cifra={{ clp: 123000 }} filas={[{ label: "Mitad cobrada", clp: 456000, base: "neto" }]} fuente="…" />`.
 * One big number per person (28 px), rows below, source folded. The colour chip is the person's token
 * (`--color-person-t` / `-s`); the name is always written out.
 */
import type { ReactNode } from "react";
import { Fuente } from "./Fuente";
import { Monto, type MontoBase } from "./Monto";

export interface PartnerRow {
  label: string;
  clp: number | null;
  estimado?: boolean;
  base?: MontoBase;
}

export function PartnerCard({ socio, titulo, cifra, filas = [], fuente, children }: {
  socio: "tatiana" | "sebastian";
  titulo: string;
  cifra: { clp: number | null; estimado?: boolean; base?: MontoBase };
  filas?: PartnerRow[];
  fuente?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <section aria-label={titulo} className="rounded-lg border border-line bg-canvas-raised px-4 py-3">
      <h3 className="flex items-center gap-2 text-[13px] font-semibold text-ink">
        <span aria-hidden="true" className={`inline-block h-2.5 w-2.5 rounded-full ${socio === "tatiana" ? "bg-person-t" : "bg-person-s"}`} />
        {titulo}
      </h3>
      <p className="mt-0.5 text-[26px] font-bold leading-tight tracking-tight text-ink">
        <Monto clp={cifra.clp} estimado={cifra.estimado} base={cifra.base} contar />
      </p>
      {filas.length > 0 ? (
        <dl className="mt-3 divide-y divide-line text-[13px]">
          {filas.map((f) => (
            <div key={f.label} className="flex items-baseline justify-between gap-3 py-1.5">
              <dt className="text-ink-muted">{f.label}</dt>
              <dd className="text-right text-ink"><Monto clp={f.clp} estimado={f.estimado} base={f.base} /></dd>
            </div>
          ))}
        </dl>
      ) : null}
      {children}
      {fuente ? <div className="mt-2"><Fuente>{fuente}</Fuente></div> : null}
    </section>
  );
}
