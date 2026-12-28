/** Test helper: renders children as a signed-in person (the panel reads who is typing from the session). Fictional people only. */
import type { ReactNode } from "react";
import { AuthSessionContext } from "../../../../context/AuthSessionContext";

export const PERSONA = { operatorId: "op-yo", email: "yo@example.invalid", displayName: "Tatiana Ficticia", role: "owner" };

export function ComoPersona({ children, id = PERSONA.operatorId, nombre = PERSONA.displayName }: { children: ReactNode; id?: string; nombre?: string }) {
  return (
    <AuthSessionContext.Provider value={{ session: { kind: "signed_in", operator: { ...PERSONA, operatorId: id, displayName: nombre }, method: "test", profile: null }, signOut: async () => true }}>
      {children}
    </AuthSessionContext.Provider>
  );
}
