/**
 * The «Impuestos» tab of «Finanzas (nuevo)»: who pays what, what is due next (and «Ya lo pagamos» to register it),
 * the debt with Tesorería, past months, the April renta and the IVA chart. The long parts (the F29 sum, past months,
 * renta scenarios) are folded closed, so the page stays short.
 */
import { FinShell } from "../shell/FinShell";
import type { Panel } from "../shell/store";
import { AlertasFiscales } from "./AlertasFiscales";
import { F29Suma } from "./F29Suma";
import { IvaChart } from "./IvaChart";
import { Meses } from "./Meses";
import { Proximo, QuienPaga } from "./Proximo";
import { RevisionPlegable } from "./RevisionPlegable";
import { Renta } from "./Renta";
import { Tesoreria } from "./Tesoreria";

function ImpuestosBody({ S, registrarAbrir }: Panel) {
  return (
    <div className="space-y-3">
      <div>
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Impuestos</h2>
        <p className="mt-1 max-w-3xl text-[13px] text-ink-muted">Qué hay que pagar al SII y a Tesorería, y cuándo. Montos en pesos; cada uno dice qué es (IVA, PPM, neto…) y si es ≈ estimado.</p>
      </div>
      <AlertasFiscales S={S} />
      <QuienPaga S={S} />
      <Proximo S={S} registrarAbrir={registrarAbrir} />
      <F29Suma S={S} />
      <Tesoreria S={S} />
      <Meses S={S} registrarAbrir={registrarAbrir} />
      <Renta S={S} />
      <IvaChart S={S} />
      <RevisionPlegable />
    </div>
  );
}

export function ImpuestosTab() {
  return <FinShell active="impuestos">{(p) => <ImpuestosBody {...p} />}</FinShell>;
}
