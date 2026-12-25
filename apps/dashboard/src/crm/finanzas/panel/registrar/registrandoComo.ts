/**
 * «Registrando como: Tatiana / Sebastián»: who is at the keyboard. The OTHER partner confirms a transfer
 * (estudio/05 #31), so the Registrar sheet and the Movimientos «Confirmar» buttons share this one choice
 * (kept for the browser session, not saved anywhere; default Tatiana).
 */
import { useSyncExternalStore } from "react";
import type { Socio } from "../snapshot/types";

let actual: Socio = "tatiana";
const oyentes = new Set<() => void>();

export function elegirRegistrandoComo(w: Socio): void {
  if (w === actual) return;
  actual = w;
  oyentes.forEach((f) => f());
}

export function useRegistrandoComo(): [Socio, (w: Socio) => void] {
  const me = useSyncExternalStore((f) => { oyentes.add(f); return () => oyentes.delete(f); }, () => actual);
  return [me, elegirRegistrandoComo];
}
