/** The one table of «Movimientos»: caja rows and partner rows merged, newest first; date and amount edit in the cell. */
import { useRef } from "react";
import { Badge, Button, fmtDate } from "../../../ui";
import { crmHash } from "../../../crmRoute";
import { DOC_ACCEPT } from "../../nueva/docsApi";
import { FinTable, type Col } from "../../nueva/FinTable";
import { clp } from "../../nueva/plataCalc";
import { Monto } from "../kit/Monto";
import { NOMBRE } from "../shell/acciones";
import { usePanel } from "../shell/store";
import type { Socio } from "../snapshot/types";
import { Editable } from "./Editable";
import { type Unidad } from "./movimientosModelo";

const UNIDAD: Record<string, string> = { cobro: "con IVA", pago_proveedor: "con IVA", gasto: "con IVA", entrega: "sin IVA", devolucion: "sin IVA", adelanto: "sin IVA", factoring: "depositado", impuesto: "pesos" };
const quien = (u: Unidad) => u.who ?? (u.kind === "cobro" ? "el cliente" : u.kind === "factoring" ? "la financiera" : u.kind === "impuesto" ? "SII / TGR" : "sin dato");
const diaCorto = (iso: string) => new Date(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)) - 1, Number(iso.slice(8, 10))).toLocaleDateString("es-CL", { day: "numeric", month: "short" }).replace(".", "");
const corto = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
/** Why a row that is not a partner transfer has no «Quitar», «Adjuntar» or edit here (no command takes it by this row). */
const SIN_ORDEN = "Esta fila viene de un cobro, un gasto o un pago a proveedor: aún no hay una orden para cambiarla desde aquí. Se corrige en su venta o en Papeles.";

export interface Acciones {
  me: Socio;
  fecha: (u: Unidad, iso: string) => void;
  monto: (u: Unidad, n: number) => void;
  confirmar: (u: Unidad) => void;
  adjuntar: (u: Unidad, archivo: File) => void;
  quitar: (u: Unidad) => void;
}

export function TablaMovimientos({ rows, acc, abiertas, alternar }: { rows: Unidad[]; acc: Acciones; abiertas: ReadonlySet<string>; alternar: (key: string) => void }) {
  const { S, ir } = usePanel();
  const archivo = useRef<HTMLInputElement>(null);
  const para = useRef<Unidad | null>(null);
  const venta = (u: Unidad) => S.ventas.find((v) => v.caso_id === u.ventaId) ?? null;
  /** One amount column: «+» came in, «−» went out; the word under it says which, and with or without IVA. */
  const montoDe = (u: Unidad) => {
    const entra = !u.fuera && u.entra > 0;
    const n = entra ? u.entra : u.sale;
    if (!n) return null;
    const signo = entra ? "+" : "−";
    const pie = `${entra ? "entra" : "sale"} · ${u.fuera ? "fuera de la caja" : UNIDAD[u.kind]}`;
    if (!u.editable) return <span title={SIN_ORDEN}>{signo} <Monto clp={n} /><small className="block text-[10px] text-ink-faint">{pie}</small></span>;
    return <span>{signo} <Editable kind="monto" valor={n} texto={clp(n)} ariaLabel={`Monto ${clp(n)}: cambiar`} titulo="Cambiar el monto: queda por confirmar otra vez" onSave={(v) => acc.monto(u, Number(v))} /><small className="block text-[10px] text-ink-faint">{pie}</small></span>;
  };
  const cols: Col<Unidad>[] = [
    { key: "fecha", label: "Fecha", width: "5.5rem", cell: (u) => (u.editable ? <Editable kind="fecha" valor={u.fecha} texto={diaCorto(u.fecha)} ariaLabel={`Fecha ${fmtDate(u.fecha)}: cambiar`} titulo="Cambiar la fecha: queda por confirmar otra vez" onSave={(v) => acc.fecha(u, String(v))} /> : <span className="tabular-nums" title={SIN_ORDEN}>{diaCorto(u.fecha)}</span>) },
    { key: "que", label: "Qué pasó", cell: (u) => {
      const v = venta(u);
      const abierta = abiertas.has(u.key);
      return (
        <div className="w-[15rem] min-[1440px]:w-[19rem] max-w-full whitespace-normal py-1.5 leading-snug">
          <b className="font-semibold text-ink">{u.label}</b>
          <span className="block break-words text-xs text-ink-muted">{abierta || !u.long ? u.full : u.texto}{u.long ? <button type="button" aria-expanded={abierta} onClick={() => alternar(u.key)} className="ml-1.5 text-accent underline underline-offset-2">{abierta ? "ver menos" : "ver todo"}</button> : null}</span>
          <small className="block text-[11px] text-ink-faint">{quien(u)}
            {v ? <> · venta: <a href={crmHash("fn-ventas", v.caso_id)} onClick={(e) => { e.preventDefault(); ir("ventas", v.caso_id); }} className="text-accent underline underline-offset-2">{corto(v.cliente, 30)}</a></> : null}
            {" · "}{u.fuera ? "fuera de la caja" : <>caja después <Monto clp={u.saldo ?? 0} /></>}</small>
        </div>
      );
    } },
    { key: "monto", label: "Monto", align: "right", width: "8rem", cell: montoDe },
    { key: "estado", label: "Estado y acciones", cell: (u) => (
      <div className="flex w-[11.5rem] min-[1440px]:w-[14rem] max-w-full flex-wrap items-center gap-1.5 whitespace-normal py-1.5">
        {u.estado === "por_confirmar" ? (
          <>
            <Badge tone="warn" glyph={false}>por confirmar</Badge>
            {u.confirma === acc.me ? <Button variant="secondary" onClick={() => acc.confirmar(u)} aria-label={`Confirmar ${u.label} del ${fmtDate(u.fecha)}`} title="La confirma quien no la anotó">Confirmar</Button> : <span className="text-[11px] text-ink-muted">lo confirma {NOMBRE[u.confirma as Socio]}</span>}
          </>
        ) : <Badge tone="good">{u.estado === "confirmada" ? "confirmado" : "registrado"}</Badge>}
        {u.comprobante === false ? (
          <>
            <Badge tone="warn">sin comprobante</Badge>
            <Button variant="quiet" disabled={!u.editable} title={u.editable ? undefined : SIN_ORDEN} onClick={() => { para.current = u; archivo.current?.click(); }} aria-label={`Adjuntar comprobante de ${u.label} del ${fmtDate(u.fecha)}`}>Adjuntar</Button>
          </>
        ) : u.archivo ? <span className="break-all text-[11px] text-ink-muted">📎 {u.archivo}</span> : null}
        {u.antes ? <Badge tone="neutral" title="Es de antes del 1 de diciembre: no cuenta en las cuentas de los socios">antes del 1 dic</Badge> : null}
        <Button variant="quiet" disabled={!u.editable} title={u.editable ? undefined : SIN_ORDEN} onClick={() => acc.quitar(u)} aria-label={`Quitar ${u.label} de ${clp(u.monto)} del ${fmtDate(u.fecha)}`}>Quitar</Button>
      </div>
    ) },
  ];
  return (
    <>
      <FinTable cols={cols} rows={rows} rowKey={(u) => u.key} maxHeight="none" label="Movimientos de plata, el más nuevo primero"
        empty={<>Ningún movimiento con ese filtro. Prueba otro filtro o borra la búsqueda.</>} />
      <input ref={archivo} type="file" hidden accept={DOC_ACCEPT} aria-label="Comprobante" onChange={(e) => { const x = e.target.files?.[0]; if (x && para.current) acc.adjuntar(para.current, x); e.target.value = ""; }} />
    </>
  );
}
