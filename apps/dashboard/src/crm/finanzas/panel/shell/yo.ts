/**
 * Who is at the keyboard: the signed-in person, as the API sees them (it records the signed-in operator on everything it saves,
 * and refuses a confirmation by the one who registered or last edited a transfer). `socio` is the partner this person is, when
 * the display name says so; a person who is neither (an admin) can still register and confirm, and is told so plainly.
 */
import { useMemo } from "react";
import { useAuthSession } from "../../../../context/AuthSessionContext";
import type { MovimientoSocio, Socio } from "../snapshot/types";

export interface Yo { id: string; nombre: string; socio: Socio | null }

/** The partner a display name belongs to («Tatiana …», «Sebastián …»); null for anyone else. */
export function socioDe(nombre: string): Socio | null {
  const n = nombre.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  return n.includes("tatiana") ? "tatiana" : n.includes("sebastian") ? "sebastian" : null;
}

export const yoDe = (id: string, nombre: string): Yo => ({ id, nombre, socio: socioDe(nombre) });

export function useYo(): Yo {
  const { session } = useAuthSession();
  return useMemo(
    () => (session.kind === "signed_in" ? yoDe(session.profile?.id ?? session.operator.operatorId, session.profile?.displayName ?? session.operator.displayName) : yoDe("", "tu usuario")),
    [session],
  );
}

/** The API's rule, as the buttons need it: a transfer waiting for confirmation is confirmed by anyone but the one who registered it or edited it last. */
export const puedeConfirmar = (t: Pick<MovimientoSocio, "estado" | "registrada_por" | "editada_por_id">, yo: Pick<Yo, "id">): boolean =>
  t.estado === "por_confirmar" && !!yo.id && t.registrada_por?.id !== yo.id && t.editada_por_id !== yo.id;

/** Who confirms what this person registers, in words. */
export const quienConfirmaLo = (yo: Pick<Yo, "socio">): string => (yo.socio === "tatiana" ? "Sebastián" : yo.socio === "sebastian" ? "Tatiana" : "otra persona");

const SOCIO_NOMBRE: Record<Socio, string> = { tatiana: "Tatiana", sebastian: "Sebastián" };
/** Who confirms a transfer when nobody is excluded by being the one who registers it: the one who did not move the money (Sebastián receives a devolución and an adelanto's cash leaves Tatiana's half; an entrega is his, so Tatiana confirms it). */
const CONFIRMA_POR_DEFECTO: Record<"entrega" | "devolucion" | "adelanto", Socio> = { entrega: "tatiana", devolucion: "sebastian", adelanto: "sebastian" };

/** The ONE sentence about who confirms a transfer, shown before saving and in the toast after: the other partner when a partner registers it; by kind when an administrator (neither partner) does. */
export function fraseConfirma(registra: { socio: Socio | null; nombre: string }, tipo: "entrega" | "devolucion" | "adelanto"): string {
  if (registra.socio) return `Lo confirma ${SOCIO_NOMBRE[registra.socio === "tatiana" ? "sebastian" : "tatiana"]} desde su sesión: quien lo anota no puede confirmarlo.`;
  return `Entraste como ${registra.nombre}, que no es uno de los socios, y no puedes confirmarlo. Lo confirma ${SOCIO_NOMBRE[CONFIRMA_POR_DEFECTO[tipo]]} desde su sesión.`;
}
