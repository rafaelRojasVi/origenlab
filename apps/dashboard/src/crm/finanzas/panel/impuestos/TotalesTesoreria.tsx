/** «Anotar lo que dice Tesorería»: what its Certificado de Deuda says each overdue giro costs WITH surcharges (`record-tgr-giro-totals`), typed from the site on a day. */
import { useState } from "react";
import { fmtDate } from "../../../ui";
import { FechaInput, useChequeoFechas } from "../kit/FechaInput";
import { Campo, Hoja } from "../kit/Hoja";
import { MontoInput } from "../kit/MontoInput";
import { usePanel } from "../shell/store";

export function TotalesTesoreria({ onClose }: { onClose: () => void }) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const giros = S.impuestos.giros.filter((g) => g.vencido);
  const [fecha, setFecha] = useState(hoy);
  const [montos, setMontos] = useState<Record<number, number>>({});
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const enviar = () => {
    const mal = chequeo.problema();
    if (mal) return setError(mal);
    const lista = giros.filter((g) => montos[g.folio] > 0).map((g) => ({ folio: g.folio, total_clp: montos[g.folio] }));
    if (!fecha || fecha > hoy) return setError("Escribe el día en que se leyó Tesorería; no puede ser futuro.");
    if (!lista.length) return setError("Escribe el total de al menos un giro.");
    setError(null);
    void guardar({ k: "tesoreria_totales", fecha, giros: lista }, { alTerminar: onClose });
  };
  return (
    <Hoja titulo="Anotar lo que dice Tesorería" subtitulo="El total con reajuste, interés y multa de cada giro, de su Certificado de Deuda" onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label="Día en que se leyó" htmlFor="t-fecha"><FechaInput id="t-fecha" label="Día en que se leyó" value={fecha} onChange={setFecha} hoy={hoy} {...chequeo.fecha("t-fecha")} /></Campo>
      {giros.length ? giros.map((g) => (
        <Campo key={g.folio} label={`Giro N.º ${g.folio} · vence el ${fmtDate(g.vence)} (pesos)`} htmlFor={`t-${g.folio}`}
          ayuda={g.total_con_recargos_tgr !== null ? `Hoy figura ${g.total_con_recargos_tgr.toLocaleString("es-CL")} pesos${g.tgr_leido_el ? ` al ${fmtDate(g.tgr_leido_el)}` : ""}. Déjalo vacío si no lo leíste.` : "Déjalo vacío si no lo leíste."}>
          <MontoInput id={`t-${g.folio}`} value={montos[g.folio] ?? 0} onChange={(n) => setMontos((m) => ({ ...m, [g.folio]: n }))} label={`Total del giro ${g.folio}`} />
        </Campo>
      )) : <p className="text-sm text-ink-muted">No hay giros vencidos que anotar.</p>}
      <p className="text-xs text-ink-muted">Una lectura más antigua que la ya anotada de un giro se rechaza. El saldo del SII no cambia.</p>
    </Hoja>
  );
}
