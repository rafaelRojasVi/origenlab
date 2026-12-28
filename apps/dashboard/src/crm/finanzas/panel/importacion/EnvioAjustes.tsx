/**
 * The two things a person can say about an import: the day a supplier order is ASSUMED to be paid (only to place it on the calendar;
 * it never counts as paid) and the estimate of the shipment's freight + customs (neto, one per shipment; real documents replace it).
 * One sheet for both, opened from a calendar row or from the sale's cost block. Each is saved with its «Deshacer».
 */
import { useState } from "react";
import { Button } from "../../../ui";
import { FechaInput, useChequeoFechas } from "../kit/FechaInput";
import { Campo, Hoja } from "../kit/Hoja";
import { MontoInput } from "../kit/MontoInput";
import { usePanel } from "../shell/store";
import type { PedidoRef } from "../shell/acciones";
import type { Clp, Iso } from "../snapshot/types";

export type ModoEnvio = "dia" | "estimacion";

export function EnvioHoja({ titulo, pedidos, modos, onClose, diaInicial, estimacionInicial }: {
  titulo: string; pedidos: PedidoRef[]; modos: ModoEnvio[]; onClose: () => void; diaInicial?: Iso | null; estimacionInicial?: Clp | null;
}) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const dia0 = diaInicial ?? pedidos.find((p) => p.fecha_supuesta)?.fecha_supuesta ?? null;
  const anotada = pedidos.find((p) => p.import_estimate_clp !== null)?.import_estimate_clp ?? null; // what a person typed and the API stored
  const est0 = estimacionInicial ?? anotada; // what the screen shows now (may be the quotes' estimate: typing the same number still saves it as hand-set)
  const [dia, setDia] = useState(dia0 ?? "");
  const [est, setEst] = useState(est0 ?? 0);
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const quitarEstimacion = async () => { if (await guardar({ k: "envio_estimacion", pedidos, clp: null })) onClose(); };
  const enviar = async () => {
    const mal = chequeo.problema();
    if (mal) return setError(mal);
    const cambiaDia = modos.includes("dia") && dia !== (dia0 ?? "");
    const cambiaEst = modos.includes("estimacion") && est !== (anotada ?? 0);
    if (!cambiaDia && !cambiaEst) return setError("No cambiaste nada.");
    setError(null);
    let ok = true;
    if (cambiaDia) ok = await guardar({ k: "pedido_fecha", pedidos, dia: dia || null });
    if (ok && cambiaEst) ok = await guardar({ k: "envio_estimacion", pedidos, clp: est > 0 ? est : null });
    if (ok) onClose();
  };
  return (
    <Hoja titulo={titulo} subtitulo={`${pedidos.length} ${pedidos.length === 1 ? "pedido" : "pedidos"} a proveedor`} onClose={onClose} onSubmit={() => void enviar()} guardando={guardando} error={error}>
      {modos.includes("dia") ? (
        <Campo label="Fecha supuesta de pago" htmlFor="e-dia" ayuda="Solo ubica el pago en el calendario y fecha los costos de la importación. No cuenta como pagado: el pago se anota con «Registrar». Déjalo vacío para quitarla.">
          <FechaInput id="e-dia" label="Fecha supuesta de pago" value={dia} onChange={setDia} hoy={hoy} {...chequeo.fecha("e-dia")} />
        </Campo>
      ) : null}
      {modos.includes("estimacion") ? (
        <Campo label="Estimación de flete y aduana del envío (neto, pesos)" htmlFor="e-est" ayuda="Una sola para todo el envío, sin IVA. Los documentos reales (factura de flete, DIN) la reemplazan. Para quitarla usa «Quitar la estimación»: vuelve la de las cotizaciones.">
          <MontoInput id="e-est" value={est} onChange={setEst} label="Estimación de flete y aduana en pesos, neto" ceroSignifica="Con 0 se quita la estimación" />
          {anotada !== null ? <Button variant="quiet" onClick={() => void quitarEstimacion()} disabled={guardando}>Quitar la estimación</Button> : null}
        </Campo>
      ) : null}
    </Hoja>
  );
}

/** A button that opens the sheet. */
export function EnvioBoton({ etiqueta, modos, pedidos, titulo, variant = "secondary", diaInicial, estimacionInicial }: {
  etiqueta: string; modos: ModoEnvio[]; pedidos: PedidoRef[]; titulo: string; variant?: "secondary" | "quiet"; diaInicial?: Iso | null; estimacionInicial?: Clp | null;
}) {
  const [abierto, setAbierto] = useState(false);
  if (!pedidos.length || pedidos.some((p) => p.version === null)) return null;
  return <><Button variant={variant} onClick={() => setAbierto(true)}>{etiqueta}</Button>{abierto ? <EnvioHoja titulo={titulo} pedidos={pedidos} modos={modos} diaInicial={diaInicial} estimacionInicial={estimacionInicial} onClose={() => setAbierto(false)} /> : null}</>;
}
