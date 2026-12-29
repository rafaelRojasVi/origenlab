/** «Mostrar quitadas»: the pedidos, gastos and pagos taken out of the books (who, when, why), each with «Restaurar»; the snapshot is read again after one comes back. */
import { useState } from "react";
import { Button } from "../../../ui";
import { QuitadasPanel } from "../../nueva/RegistroPanel";
import { usePanel } from "../shell/store";

export function MostrarQuitadas() {
  const { refrescar } = usePanel();
  const [abierto, setAbierto] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={() => setAbierto(true)}>Mostrar quitadas</Button>
      {abierto ? <QuitadasPanel onClose={() => setAbierto(false)} onRestored={() => void refrescar()} /> : null}
    </>
  );
}
