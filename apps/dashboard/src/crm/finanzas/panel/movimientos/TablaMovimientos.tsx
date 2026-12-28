/** The one table of «Movimientos»: caja rows and partner rows merged, newest first; date and amount edit in the cell. */
import { Button, fmtDate } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { crmHash } from "../../../crmRoute";
import { FinTable, type Col } from "../../nueva/FinTable";
import { clp } from "../../nueva/plataCalc";
import { nombreVenta } from "../kit/cliente";
import { Monto } from "../kit/Monto";
import { Archivos } from "../docs/Archivos";
import { Historial } from "../kit/Historial";
import { usePanel } from "../shell/store";
import { quienConfirmaLo, useYo } from "../shell/yo";
import { Editable } from "./Editable";
import { puedeConfirmar, type Unidad } from "./movimientosModelo";

/** What the amount is, in words: with or without IVA, or what it is when it has none. */
const UNIDAD: Record<string, string> = { cobro: "con IVA", pago_proveedor: "con IVA", gasto: "con IVA", entrega: "entre socios, sin IVA", devolucion: "entre socios, sin IVA", adelanto: "entre socios, sin IVA", factoring: "depositado por la financiera, con IVA, sin su descuento", impuesto: "pesos de impuesto" };
/** A company expense paid with no invoice (a transfer): the sum paid, with no IVA to split. */
const SIN_FACTURA = "pagado, sin factura (sin IVA aparte)";
const quien = (u: Unidad) => u.who ?? (u.kind === "cobro" ? "el cliente" : u.kind === "factoring" ? "la financiera" : u.kind === "impuesto" ? "SII / Tesorería" : "quién lo hizo: sin anotar");
const diaCorto = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))).toLocaleDateString("es-CL", { day: "numeric", month: "short" }).replace(".", "");
/** Why a row that is not a partner transfer has no «Quitar» or edit here (no command takes it by this row). Its files can still be opened, attached and removed. */
const SIN_ORDEN = "Esta fila viene de un cobro, un gasto o un pago a proveedor: aún no hay una orden para cambiarla desde aquí. Se corrige en su venta o en Papeles.";

export interface Acciones {
  fecha: (u: Unidad, iso: string) => void;
  monto: (u: Unidad, n: number) => void;
  confirmar: (u: Unidad) => void;
  quitar: (u: Unidad) => void;
  separar: (u: Unidad) => void;
}

export function TablaMovimientos({ rows, acc, abiertas, alternar }: { rows: Unidad[]; acc: Acciones; abiertas: ReadonlySet<string>; alternar: (key: string) => void }) {
  const { S, ir } = usePanel();
  const yo = useYo();
  const venta = (u: Unidad) => S.ventas.find((v) => v.caso_id === u.ventaId) ?? null;
  const sinFactura = new Set(S.socios.gastos_empresa.items.map((g) => `${g.fecha}|${g.monto}`));
  /** One amount column: «+» came in, «−» went out; the word under it says which, and with or without IVA. */
  const montoDe = (u: Unidad) => {
    const entra = !u.fuera && u.entra > 0;
    const n = entra ? u.entra : u.sale;
    if (!n) return null;
    const signo = entra ? "+" : "−";
    const pie = `${entra ? "entra" : "sale"} · ${u.fuera ? "pagado directo por un socio, fuera de la caja" : u.kind === "gasto" && sinFactura.has(`${u.fecha}|${u.sale}`) ? SIN_FACTURA : UNIDAD[u.kind]}`;
    if (!u.editable) return <span title={SIN_ORDEN}>{signo} <Monto clp={n} /><small className="block whitespace-normal text-xs text-ink-faint">{pie}</small></span>;
    return <span>{signo} <Editable kind="monto" valor={n} texto={clp(n)} ariaLabel={`Monto ${clp(n)}: cambiar`} titulo="Cambiar el monto: queda por confirmar otra vez" hoy={S.meta.fecha_datos} onSave={(v) => acc.monto(u, Number(v))} /><small className="block whitespace-normal text-xs text-ink-faint">{pie}</small></span>;
  };
  const cols: Col<Unidad>[] = [
    { key: "fecha", label: "Fecha", width: "5.5rem", cell: (u) => (u.editable ? <Editable kind="fecha" valor={u.fecha} texto={diaCorto(u.fecha)} ariaLabel={`Fecha ${fmtDate(u.fecha)}: cambiar`} titulo="Cambiar la fecha: queda por confirmar otra vez" hoy={S.meta.fecha_datos} onSave={(v) => acc.fecha(u, String(v))} /> : <span className="tabular-nums" title={SIN_ORDEN}>{diaCorto(u.fecha)}</span>) },
    { key: "que", label: "Qué pasó", cell: (u) => {
      const v = venta(u);
      const abierta = abiertas.has(u.key);
      return (
        <div className="w-[15rem] min-[1440px]:w-[19rem] max-w-full whitespace-normal py-1.5 leading-snug">
          <b className="font-semibold text-ink">{u.label}</b>
          <span className="block break-words text-xs text-ink-muted">{abierta || !u.long ? u.full : u.texto}{u.long ? <button type="button" aria-expanded={abierta} onClick={() => alternar(u.key)} className="ml-1.5 text-accent max-sm:!min-h-0 underline underline-offset-2">{abierta ? "ver menos" : "ver detalle"}</button> : null}</span>
          {abierta && u.referencia ? <span className="block text-xs text-ink-faint">Referencia del banco: {u.referencia}</span> : null}
          <small className="block text-xs text-ink-faint">{quien(u)}
            {v ? <> · venta: <a href={crmHash("fn-ventas", v.caso_id)} onClick={(e) => { e.preventDefault(); ir("ventas", v.caso_id); }} className="text-accent underline underline-offset-2">{nombreVenta(S, v).texto}</a></> : null}
            {" · "}{u.fuera ? "fuera de la caja" : <>caja anotada después <Monto clp={u.saldo ?? 0} />{(u.saldo ?? 0) < 0 ? " (negativa: solo suma lo anotado desde el 1 dic, no es la caja que muestra el banco)" : ""}</>}</small>
        </div>
      );
    } },
    { key: "monto", label: "Monto", align: "right", width: "8rem", cell: montoDe },
    { key: "estado", label: "Estado y acciones", cell: (u) => (
      <div className="flex w-[11.5rem] min-[1440px]:w-[14rem] max-w-full flex-wrap items-center gap-1.5 whitespace-normal py-1.5">
        {u.estado === "por_confirmar" ? (
          <>
            <Badge tone="warn" glyph={false}>por confirmar</Badge>
            {u.socioRow && puedeConfirmar(u, yo) ? <span className="basis-full text-xs text-ink-muted">Falta tu confirmación (la da quien no lo anotó): cuenta en las cifras, pero puede cambiar.</span> : null}
            {puedeConfirmar(u, yo) ? <Button variant="secondary" onClick={() => acc.confirmar(u)} aria-label={`Confirmar ${u.label} del ${fmtDate(u.fecha)}`} title="La confirma quien no la anotó">Confirmar</Button> : <span className="text-xs text-ink-muted">{u.socioRow ? `lo confirma ${yo.socio ? quienConfirmaLo(yo) : "otra persona"}, no quien lo anotó` : "por confirmar"}</span>}
          </>
        ) : <Badge tone="good">{u.estado === "confirmada" ? "confirmado" : "registrado"}</Badge>}
        {u.comprobante === false || u.docs.length ? <Archivos titulo={`${u.label} del ${fmtDate(u.fecha)}`} sujeto={u.sujeto} docs={u.docs} soloVer={u.socioRow?.estado === "quitada"} /> : u.sujeto ? <Archivos titulo={`${u.label} del ${fmtDate(u.fecha)}`} sujeto={u.sujeto} docs={u.docs} /> : null}
        {u.socioRow?.tipo === "entrega" && u.socioRow.estado !== "quitada" ? (
          <span className="flex basis-full flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-muted">
            <span>ya en gastos <Monto clp={u.socioRow.asignado} /> · <b className={u.socioRow.por_asignar > 0 ? "font-semibold text-ink" : "font-normal"}>queda por separar <Monto clp={u.socioRow.por_asignar} /></b></span>
            <Button variant="quiet" onClick={() => acc.separar(u)} aria-label={`Separar la entrega de ${clp(u.monto)} del ${fmtDate(u.fecha)}`} title="Repartir esta entrega entre compras, ventas o un adelanto de Tatiana">Separar</Button>
          </span>
        ) : null}
        {u.antes ? <Badge tone="neutral" title="Es de antes del 1 de diciembre: no cuenta en las cuentas de los socios">antes del 1 dic</Badge> : null}
        <Button variant="quiet" disabled={!u.editable} title={u.editable ? undefined : SIN_ORDEN} onClick={() => acc.quitar(u)} aria-label={`Quitar ${u.label} de ${clp(u.monto)} del ${fmtDate(u.fecha)}`}>Quitar</Button>
        {u.sujeto ? <Historial subject={{ kind: u.sujeto.tipo, id: u.sujeto.id }} nombre={`${u.label} del ${fmtDate(u.fecha)}`} /> : null}
      </div>
    ) },
  ];
  return (
    <>
      <FinTable cols={cols} rows={rows} rowKey={(u) => u.key} maxHeight="none" label="Movimientos de plata, el más nuevo primero"
        empty={<>Ningún movimiento con ese filtro. Prueba otro filtro o borra la búsqueda.</>} />
    </>
  );
}
