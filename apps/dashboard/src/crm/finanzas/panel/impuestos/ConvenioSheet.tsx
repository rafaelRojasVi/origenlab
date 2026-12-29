/** «Anotar un convenio»: the Tesorería agreement a person reads on its resolution, with its instalments. «Deshacer» takes it out again. */
import { useState } from "react";
import { Button } from "../../../ui";
import { clp } from "../../nueva/plataCalc";
import { EnteroInput } from "../kit/EnteroInput";
import { FechaInput, useChequeoFechas } from "../kit/FechaInput";
import { Campo, Hoja, INPUT } from "../kit/Hoja";
import { MontoInput } from "../kit/MontoInput";
import { usePanel } from "../shell/store";
import type { CuotaNueva } from "../shell/acciones";
import { armarCuotas, foliosDe, problemaConvenio } from "./convenioModelo";

export function ConvenioSheet({ onClose }: { onClose: () => void }) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const [resolucion, setResolucion] = useState("");
  const [fecha, setFecha] = useState(hoy);
  const [folios, setFolios] = useState("");
  const [total, setTotal] = useState(0);
  const [condonacion, setCondonacion] = useState(false);
  const [nota, setNota] = useState("");
  const [n, setN] = useState(12);
  const [primera, setPrimera] = useState("");
  const [cada, setCada] = useState(0);
  const [cuotas, setCuotas] = useState<CuotaNueva[]>([]);
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const sinConvenio = S.impuestos.giros.filter((g) => !g.en_convenio_anotado);
  const armar = () => {
    if (!(n >= 1 && n <= 48) || !primera || !(cada > 0)) return setError("Para armar las cuotas escribe cuántas son (1 a 48), cuándo vence la primera y de cuánto es cada una.");
    setError(null);
    setCuotas(armarCuotas(n, primera, cada));
  };
  const cambiar = (i: number, p: Partial<CuotaNueva>) => setCuotas((L) => L.map((q, j) => (j === i ? { ...q, ...p } : q)));
  const enviar = () => {
    const sinDia = chequeo.problema();
    if (sinDia) return setError(sinDia);
    const mal = problemaConvenio({ resolucion, fecha, hoy, folios, total, cuotas });
    if (mal) return setError(mal);
    setError(null);
    void guardar({ k: "convenio_anotar", resolucion, fecha, giros: foliosDe(folios) as number[], total, condonacion, nota, cuotas }, { alTerminar: onClose });
  };
  return (
    <Hoja titulo="Anotar un convenio" subtitulo="Convenio de pago con Tesorería, como dice su resolución" onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label="Resolución n.º" htmlFor="c-res"><input id="c-res" value={resolucion} maxLength={60} onChange={(e) => setResolucion(e.target.value)} className={INPUT} /></Campo>
      <Campo label="Día en que se acordó" htmlFor="c-fecha"><FechaInput id="c-fecha" label="Día en que se acordó" value={fecha} onChange={setFecha} hoy={hoy} {...chequeo.fecha("c-fecha")} /></Campo>
      <Campo label="Giros que cubre (folio del SII)" htmlFor="c-giros" ayuda={sinConvenio.length ? `Giros sin convenio anotado: ${sinConvenio.map((g) => g.folio).join(", ")}.` : "Varios folios se separan con coma."}><input id="c-giros" value={folios} onChange={(e) => setFolios(e.target.value)} className={INPUT} placeholder="folio, folio" inputMode="numeric" /></Campo>
      <Campo label="Total del convenio (pesos, con IVA)" htmlFor="c-total"><MontoInput id="c-total" value={total} onChange={setTotal} label="Total del convenio en pesos" /></Campo>
      <label className="flex items-center gap-2 text-[13px] text-ink"><input type="checkbox" checked={condonacion} onChange={(e) => setCondonacion(e.target.checked)} /> Con condonación de multas e intereses</label>
      <Campo label="Nota (opcional)" htmlFor="c-nota"><input id="c-nota" value={nota} maxLength={500} onChange={(e) => setNota(e.target.value)} className={INPUT} /></Campo>
      <fieldset className="space-y-2 rounded-md border border-line p-3">
        <legend className="px-1 text-xs font-medium text-ink">Cuotas</legend>
        <div className="flex flex-wrap items-end gap-2">
          <Campo label="Cuántas" htmlFor="c-n"><EnteroInput id="c-n" label="Cuántas" value={n} onChange={setN} min={1} max={48} /></Campo>
          <Campo label="Primera vence" htmlFor="c-primera"><FechaInput id="c-primera" label="Primera vence" value={primera} onChange={setPrimera} hoy={hoy} adelante={1500} {...chequeo.fecha("c-primera")} /></Campo>
          <Campo label="Cada una (pesos)" htmlFor="c-cada"><MontoInput id="c-cada" value={cada} onChange={setCada} label="Monto de cada cuota en pesos" /></Campo>
          <Button variant="secondary" onClick={armar}>Armar las cuotas</Button>
        </div>
        {cuotas.length ? (
          <ol className="max-h-64 space-y-1 overflow-y-auto" aria-label="Cuotas del convenio">
            {cuotas.map((q, i) => (
              <li key={q.numero} className="flex items-center gap-2 text-[13px]">
                <span className="w-8 text-right tabular-nums text-ink-muted">{q.numero}</span>
                <FechaInput id={`c-v${q.numero}`} label={`Vencimiento de la cuota ${q.numero}`} value={q.vence} onChange={(d) => cambiar(i, { vence: d })} hoy={hoy} adelante={1500} {...chequeo.fecha(`c-v${q.numero}`)} />
                <MontoInput id={`c-q${q.numero}`} value={q.monto} onChange={(v) => cambiar(i, { monto: v })} label={`Monto de la cuota ${q.numero}`} />
              </li>
            ))}
          </ol>
        ) : <p className="text-xs text-ink-muted">Todavía no hay cuotas. Se arman con los tres datos de arriba y después se puede cambiar cada una.</p>}
        {cuotas.length ? <p className="text-xs text-ink-muted">{cuotas.length} cuotas; suman {clp(cuotas.reduce((a, q) => a + q.monto, 0))}. El total del convenio puede ser distinto (reajustes o condonación).</p> : null}
      </fieldset>
    </Hoja>
  );
}
