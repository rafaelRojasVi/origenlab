/** «Qué va a pasar» of a cobro with the EXACT split of the amount typed: a read-only call, a moment after the person stops typing. When it fails the form keeps its plain sentence. */
import { useEffect, useState } from "react";
import { fetchJsonGet, operatorApiUrl } from "../../../../api/operatorClient";
import type { PartesDePago } from "../snapshot/types";

export interface RepartoExacto { caso_id: string; monto: number; partes: PartesDePago | null; estimado: boolean; falta_cobrar_antes: number; falta_cobrar_despues: number; pasa_de_lo_que_falta: boolean; /** The API says why there is no split; `null` when it has one. */ texto: string | null }
export type EstadoReparto = { estado: "nada" | "calculando" | "listo" | "error"; datos: RepartoExacto | null };
const NADA: EstadoReparto = { estado: "nada", datos: null };

export function useRepartoExacto(casoId: string, monto: number, activo: boolean, esperaMs = 350): EstadoReparto {
  const [r, setR] = useState<{ clave: string; e: EstadoReparto }>({ clave: "", e: NADA });
  const clave = activo && casoId && monto > 0 ? `${casoId}|${monto}` : "";
  useEffect(() => {
    if (!clave) return;
    let vigente = true;
    const t = window.setTimeout(() => {
      fetchJsonGet<RepartoExacto>(operatorApiUrl(`/v2/workspace/finance/venta/${encodeURIComponent(casoId)}/reparto?monto=${monto}`))
        .then((datos) => { if (vigente && datos && (datos.texto === null || typeof datos.texto === "string") && (datos.texto !== null || datos.partes)) setR({ clave, e: { estado: "listo", datos } }); else if (vigente) setR({ clave, e: { estado: "error", datos: null } }); })
        .catch(() => { if (vigente) setR({ clave, e: { estado: "error", datos: null } }); });
    }, esperaMs);
    return () => { vigente = false; window.clearTimeout(t); };
  }, [clave]); // eslint-disable-line react-hooks/exhaustive-deps
  if (!clave) return NADA;
  return r.clave === clave ? r.e : { estado: "calculando", datos: null };
}
