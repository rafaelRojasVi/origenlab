/** «Historial»: who changed one row, when and why (the Registro filtered to that row); «Registro completo» is the same panel for everything. Read only, every tab can open it. */
import { useState } from "react";
import { Button } from "../../../ui";
import { RegistroPanel } from "../../nueva/RegistroPanel";

/** A quiet button on a row (an invoice, a purchase, an order, an expense, a transfer): opens that row's history. */
export function Historial({ subject, nombre }: { subject: { kind: string; id: string }; nombre: string }) {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Button variant="quiet" aria-label={`Historial de ${nombre}`} onClick={(e) => { e.stopPropagation(); setAbierto(true); }}>Historial</Button>
      {abierto ? <RegistroPanel subject={subject} title={`Historial de ${nombre}`} onClose={() => setAbierto(false)} /> : null}
    </>
  );
}

/** The whole Registro, from the header of a tab. */
export function RegistroCompleto() {
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setAbierto(true)}>Registro completo</Button>
      {abierto ? <RegistroPanel title="Registro completo" onClose={() => setAbierto(false)} /> : null}
    </>
  );
}
