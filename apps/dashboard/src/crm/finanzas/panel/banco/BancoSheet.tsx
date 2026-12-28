/** «Anotar el saldo del banco» (the bank is not connected: a person reads the balance and types it) and «Quitar esta lectura». Each one has its «Deshacer». */
import { useState } from "react";
import { Button, ConfirmDialog, fmtDate } from "../../../ui";
import { Campo, Hoja, INPUT } from "../kit/Hoja";
import { FechaInput, useChequeoFechas } from "../kit/FechaInput";
import { MontoInput } from "../kit/MontoInput";
import { usePanel } from "../shell/store";

export function BancoSheet({ onClose }: { onClose: () => void }) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const antes = S.movimientos.resumen.saldo_banco_real;
  const [fecha, setFecha] = useState(hoy);
  const [cuenta, setCuenta] = useState(antes?.cuenta && antes.cuenta !== "todas" ? antes.cuenta : "");
  const [monto, setMonto] = useState(0);
  const [nota, setNota] = useState("");
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const enviar = () => {
    const mal = chequeo.problema();
    if (mal) return setError(mal);
    if (!fecha || fecha > hoy) return setError("Escribe el día en que se leyó el saldo; no puede ser futuro.");
    if (!(monto > 0)) return setError("Escribe el saldo en pesos (distinto de cero).");
    setError(null);
    void guardar({ k: "banco_anotar", fecha, cuenta, monto, nota }, { alTerminar: onClose });
  };
  return (
    <Hoja titulo="Anotar el saldo del banco" subtitulo="Lo que dice la cartola o la app del banco, en pesos" onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label="Día en que se leyó" htmlFor="b-fecha"><FechaInput id="b-fecha" label="Día en que se leyó" value={fecha} onChange={setFecha} hoy={hoy} {...chequeo.fecha("b-fecha")} /></Campo>
      <Campo label="Cuenta (banco y últimos dígitos)" htmlFor="b-cuenta" ayuda="Si es la suma de todas las cuentas, déjalo vacío. Una lectura por cuenta y por día."><input id="b-cuenta" value={cuenta} maxLength={60} onChange={(e) => setCuenta(e.target.value)} className={INPUT} placeholder="todas" /></Campo>
      <Campo label="Saldo (pesos)" htmlFor="b-monto" ayuda="Solo pesos enteros. Es lo que hay en el banco, no lo que anotamos nosotros."><MontoInput id="b-monto" value={monto} onChange={setMonto} label="Saldo en pesos" invalid={!!error && !(monto > 0)} /></Campo>
      <Campo label="De dónde se leyó (opcional)" htmlFor="b-nota"><input id="b-nota" value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} className={INPUT} placeholder="cartola del banco, app, correo…" /></Campo>
      {antes ? <p className="text-xs text-ink-muted">Ahora vale la lectura del {fmtDate(antes.fecha)}. La nueva se usa si es de un día más nuevo; la vieja se puede quitar aparte.</p> : null}
    </Hoja>
  );
}

/** «Anotar el saldo del banco» button + its sheet. */
export function BancoBoton({ etiqueta = "Anotar el saldo del banco", variant = "secondary" }: { etiqueta?: string; variant?: "secondary" | "quiet" }) {
  const [abierto, setAbierto] = useState(false);
  return <><Button variant={variant} onClick={() => setAbierto(true)}>{etiqueta}</Button>{abierto ? <BancoSheet onClose={() => setAbierto(false)} /> : null}</>;
}

/** «Quitar esta lectura» (a reading typed wrong): asks for the reason; «Deshacer» records it again. */
export function QuitarLectura() {
  const { S, guardar } = usePanel();
  const [abierto, setAbierto] = useState(false);
  const b = S.movimientos.resumen.saldo_banco_real;
  if (!b) return null;
  return (
    <>
      <Button variant="quiet" onClick={() => setAbierto(true)}>Quitar esta lectura</Button>
      {abierto ? <ConfirmDialog title="Quitar la lectura del banco" lines={[`Lectura del ${fmtDate(b.fecha)} (${b.cuenta}).`, "La fila no se borra: queda con el motivo. «Deshacer» la vuelve a anotar."]} requireReason reasonMax={500} reasonLabel="Motivo" confirmLabel="Quitar"
        onCancel={() => setAbierto(false)} onConfirm={(motivo) => { setAbierto(false); void guardar({ k: "banco_quitar", id: b.id, motivo }); }} /> : null}
    </>
  );
}
