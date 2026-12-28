/** What a person can say about a ceded invoice: the day the client must pay the financing company, that the client already did (or did not), and the cession's papers. Each is saved with its «Deshacer». */
import { useState } from "react";
import { Button, ConfirmDialog, fmtDate } from "../../../ui";
import { Archivos } from "../docs/Archivos";
import { FechaSheet } from "../kit/FechaSheet";
import { usePanel } from "../shell/store";
import type { Financiamiento } from "../snapshot/types";
import { AlertasCesion, Liquidaciones } from "./CicloFactoring";

type Hoja = "vence" | "pago" | "no_pago" | null;

export function CesionAcciones({ i, quiet = false }: { i: Financiamiento; quiet?: boolean }) {
  const { S, guardar, guardando } = usePanel();
  const [hoja, setHoja] = useState<Hoja>(null);
  const pago = i.cliente_pago_a_la_factora;
  const hoy = S.meta.fecha_datos;
  const v = quiet ? "quiet" : "secondary";
  const cierra = () => setHoja(null);
  return (
    <>
    <AlertasCesion i={i} />
    <Liquidaciones i={i} quiet={quiet} />
    <div className="mt-2 flex flex-wrap items-center gap-2">
      <Button variant={v} onClick={() => setHoja("vence")}>{i.vence_cliente_a_factora ? "Cambiar la fecha en que el cliente le paga a la financiera" : "Fecha en que el cliente le paga a la financiera"}</Button>
      {pago ? (
        <Button variant="quiet" disabled={guardando} onClick={() => setHoja("no_pago")}>Quitar «ya pagó»</Button>
      ) : (
        <Button variant={v} onClick={() => setHoja("pago")}>✓ El cliente ya pagó a la financiera</Button>
      )}
      <Archivos titulo={`Cesión de la factura ${i.factura}`} sujeto={{ tipo: "invoice_cession", id: i.cesion_id }} docs={i.documents} tipo="otro" />
      {hoja === "vence" ? (
        <FechaSheet titulo="Fecha en que el cliente le paga a la financiera" subtitulo={`Factura ${i.factura} · cedida el ${fmtDate(i.cedida_el)} a ${i.factora}`} etiqueta="El cliente debe pagarle a la financiera el" min={i.cedida_el} valor={i.vence_cliente_a_factora} guardando={guardando} hoy={hoy}
          ayuda="Es el día que dice el contrato o el aviso de cesión. No cambia ninguna cifra: solo fija cuándo está atrasado." onClose={cierra}
          onSave={(dia) => void guardar({ k: "cesion_vence", cesionId: i.cesion_id, version: i.cesion_version, dia, antes: i.vence_cliente_a_factora }, { alTerminar: cierra })} />
      ) : null}
      {hoja === "no_pago" && pago ? (
        <ConfirmDialog title="Quitar «el cliente ya pagó a la financiera»" lines={[`Factura ${i.factura} · pagó el ${fmtDate(pago.fecha)}`, "Queda en el Registro con tu motivo. «Deshacer» lo vuelve a anotar."]} requireReason reasonMax={500} confirmLabel="Quitar"
          onCancel={cierra} onConfirm={(motivo) => { cierra(); void guardar({ k: "cesion_cliente_no_pago", cesionId: i.cesion_id, version: i.cesion_version, fecha: pago.fecha, motivo }); }} />
      ) : null}
      {hoja === "pago" ? (
        <FechaSheet titulo="El cliente ya pagó a la financiera" subtitulo={`Factura ${i.factura} · ${i.factora}`} etiqueta="Pagó el" min={i.cedida_el} max={hoy} valor={hoy} guardando={guardando} hoy={hoy}
          ayuda="Anota solo lo que sabes: la financiera lo avisó o lo viste en un documento." onClose={cierra}
          onSave={(dia) => { if (dia) void guardar({ k: "cesion_cliente_pago", cesionId: i.cesion_id, version: i.cesion_version, fecha: dia }, { alTerminar: cierra }); }} />
      ) : null}
    </div>
    </>
  );
}
