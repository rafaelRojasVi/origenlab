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
