/** «Editar» a company expense: the same fields as «Registrar › Gasto», filled in with what the row says. Saved with its «Deshacer». */
import { useState } from "react";
import { SelectInput } from "../../../ui";
import { CATEGORY_LABEL } from "../../nueva/gastosCalc";
import { singlePayer, type GastoRow, type PaidBy } from "../../nueva/gastosApi";
import { Campo, Hoja, INPUT } from "../kit/Hoja";
import { FechaInput } from "../registrar/FechaInput";
import { SIN_IVA } from "../registrar/formulario";
import { MontoInput } from "../registrar/MontoInput";
import { usePanel } from "../shell/store";

const CATEGORIAS = Object.entries(CATEGORY_LABEL).map(([value, label]) => ({ value, label }));

export function GastoEditar({ r, onClose }: { r: GastoRow; onClose: () => void }) {
  const { S, guardar, guardando } = usePanel();
  const hoy = S.meta.fecha_datos;
  const idGasto = r.refs.expense_id as string;
  // the read carries the category, the withholding and «sin IVA»; an older row without them keeps what its description says (and «Otros» when it says nothing)
  const conocida = r.categoria ?? (CATEGORY_LABEL[r.description ?? ""] ? r.description : null);
  const esCategoria = !!CATEGORY_LABEL[r.description ?? ""];
  const inicial = { fecha: r.date ?? hoy, categoria: conocida ?? "otros", detalle: esCategoria ? "" : r.description ?? "", monto: r.total, pagoCon: singlePayer(r.paid_by) || null, retencion: r.retencion_clp ?? 0, sinIva: !!r.sin_iva };
  const [fecha, setFecha] = useState(inicial.fecha);
  const [categoria, setCategoria] = useState(inicial.categoria);
  const [detalle, setDetalle] = useState(inicial.detalle);
  const [monto, setMonto] = useState(inicial.monto);
  const [retencion, setRetencion] = useState(inicial.retencion);
  const sin = SIN_IVA[categoria];
  const misma = categoria === inicial.categoria; // a category the row already had keeps its «sin IVA» even when the form has no box for it
  const [pagoCon, setPagoCon] = useState<PaidBy | "">(inicial.pagoCon ?? "");
  const [problema, setProblema] = useState<string | null>(null);
  const [fechaOk, setFechaOk] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const enviar = () => {
    if (!fecha || problema) return setError("Escribe un día real, como 10-12-2026.");
    if (fecha > hoy) return setError("Ese día todavía no ha llegado.");
    if (!fechaOk) return setError("Marca «Sí, es esa fecha» o corrige el día.");
    if (!(monto > 0)) return setError("Escribe el monto con IVA, en pesos.");
    setError(null);
    void guardar({ k: "gasto_editar", id: idGasto, version: r.version, fecha, categoria, detalle, monto, pagoCon: pagoCon || null, retencion: sin ? retencion : misma ? inicial.retencion : 0, sinIva: sin ? true : misma && inicial.sinIva, antes: inicial }, { alTerminar: onClose });
  };
  return (
    <Hoja titulo="Editar un gasto de la empresa" subtitulo="Un gasto que no viene de un pedido ni del SII. Queda en el Registro; «Deshacer» devuelve lo de antes." onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label="Categoría" htmlFor="ge-cat"><SelectInput id="ge-cat" value={categoria} onChange={setCategoria} options={CATEGORIAS} />{conocida ? null : <small className="mt-1 block text-xs text-warn">La categoría de este gasto no se lee aquí: si no la cambias, queda «Otros».</small>}</Campo>
      <Campo label="Detalle (opcional)" htmlFor="ge-det"><input id="ge-det" value={detalle} maxLength={200} onChange={(e) => setDetalle(e.target.value)} className={INPUT} /></Campo>
      <Campo label={sin ? sin.bruto : "Total con IVA, en pesos"} htmlFor="ge-monto"><MontoInput id="ge-monto" label={sin ? sin.bruto : "Total con IVA, en pesos"} value={monto} onChange={setMonto} /></Campo>
      {sin ? <Campo label={`${sin.retencion} (opcional)`} htmlFor="ge-ret"><MontoInput id="ge-ret" label={sin.retencion} value={retencion} onChange={setRetencion} cero /></Campo> : null}
      <Campo label="Día del gasto" htmlFor="ge-fecha"><FechaInput id="ge-fecha" label="Día del gasto" value={fecha} onChange={setFecha} hoy={hoy} onConfirmada={setFechaOk} onError={setProblema} /></Campo>
      <Campo label="Pagado con" htmlFor="ge-pago"><SelectInput id="ge-pago" value={pagoCon} onChange={(v) => setPagoCon(v as PaidBy | "")} options={[{ value: "", label: "Falta dato" }, { value: "sebastian", label: "Sebastián" }, { value: "tatiana", label: "Tatiana" }]} /></Campo>
    </Hoja>
  );
}
