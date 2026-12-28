/**
 * The cycle of a financed invoice (financiamiento de factura, «factoring») and the client payments of an invoice, as buttons.
 * Every save goes through the store (one command, one reload, a toast with before → after and «Deshacer»); the sheets are the old tool's own.
 */
import { useState } from "react";
import { Button, ConfirmDialog, fmtDate } from "../../../ui";
import { CederSheet, PayoutSheet } from "../../nueva/FactoringSheets";
import { cesionAlerts, type Cesion } from "../../nueva/factoringCalc";
import { Campo, Hoja } from "../kit/Hoja";
import { FechaInput, useChequeoFechas } from "../kit/FechaInput";
import { MontoInput } from "../kit/MontoInput";
import { Monto, moneyText } from "../kit/Monto";
import { usePanel } from "../shell/store";
import type { FacturaVentaFila, Financiamiento, Liquidacion } from "../snapshot/types";

/** What `PayoutSheet` reads of a cession, from the snapshot's financing row. */
export const cesionDe = (i: Financiamiento): Cesion => ({
  id: i.cesion_id, version: i.cesion_version, ceded_on: i.cedida_el, factor_name: i.factora, factor_rut: i.factora_rut, amount_ceded: i.monto_cedido_con_iva,
  recibido_clp: i.depositado, retenido_clp: i.retenido, descuento_clp: i.descuento_perdido, estado: i.estado, falta_liquidacion: i.falta_liquidacion,
  attach_to: { subject_kind: "invoice_cession", subject_id: i.cesion_id }, documents: [],
  payouts: i.liquidaciones.map((l) => ({ id: l.id, kind: l.tipo === "liberacion" ? "release" : "payout", paid_on: l.fecha, amount_clp: l.monto, retained_clp: l.retenido, document_id: l.documento })),
});

/** What is still expected from the financing company, in words (empty when nothing). */
export function loQueFalta(i: Financiamiento): string | null {
  if (i.falta_liquidacion) return `Falta que deposite: se espera hasta ${moneyText(i.monto_cedido_con_iva, { base: "con_iva" })} menos su descuento.`;
  if (i.retenido > 0) return `Falta que libere la retención: ${moneyText(i.retenido, { base: "con_iva" })}.`;
  return null;
}

const NOMBRE = (l: Liquidacion) => (l.tipo === "liberacion" ? "Retención liberada" : "Depósito");
type Hoja_ = "vence" | "pago" | "liquidacion" | "liberacion" | "deshacer" | null;

/** The buttons of one cession: deposit, release, the due day, «ya pagó», papers, undo; and its deposits, each with its ✕. */
export function Liquidaciones({ i, quiet = false }: { i: Financiamiento; quiet?: boolean }) {
  const { S, guardar, guardando } = usePanel();
  const [hoja, setHoja] = useState<Hoja_>(null);
  const [quitando, setQuitando] = useState<Liquidacion | null>(null);
  const hoy = S.meta.fecha_datos;
  const v = quiet ? "quiet" : "secondary";
  const cierra = () => setHoja(null);
  const tiene = i.liquidaciones.length > 0;
  return (
    <div className="mt-2 space-y-2">
      {tiene ? (
        <ul aria-label={`Depósitos de la financiera de la factura ${i.factura}`} className="divide-y divide-line rounded-md border border-line text-[12px]">
          {i.liquidaciones.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-2 px-2 py-1.5">
              <span>{NOMBRE(l)} del {fmtDate(l.fecha)}: <Monto clp={l.monto} base="con_iva" />{l.tipo === "liquidacion" && l.retenido ? <> · retuvo <Monto clp={l.retenido} base="con_iva" /></> : null}</span>
              <Button variant="quiet" disabled={guardando} aria-label={`Quitar el depósito del ${fmtDate(l.fecha)} de la factura ${i.factura}`} onClick={() => setQuitando(l)}>✕ Quitar</Button>
            </li>
          ))}
        </ul>
      ) : null}
      {/* The doors stay on whatever the state: a second deposit and the release of what the financing company holds back are not «shown only before the first deposit». */}
      <div className="flex flex-wrap items-center gap-2">
        <Button variant={i.falta_liquidacion ? "primary" : v} disabled={guardando} onClick={() => setHoja("liquidacion")} aria-label={`Registrar liquidación de la factura ${i.factura}${tiene ? " (otro depósito)" : ""}`}>Registrar liquidación</Button>
        {i.retenido > 0 ? <Button variant={i.falta_liquidacion ? v : "primary"} disabled={guardando} onClick={() => setHoja("liberacion")} aria-label={`Liberar retención de la factura ${i.factura}`}>Liberar retención</Button> : null}
        <Button variant="quiet" disabled={guardando} onClick={() => setHoja("deshacer")}>Deshacer la cesión</Button>
      </div>
      {i.retenido > 0 ? <p className="text-xs text-ink-muted">La financiera retiene <Monto clp={i.retenido} base="con_iva" />. «Liberar retención» anota cuando la devuelve.</p> : null}
      {hoja === "liquidacion" || hoja === "liberacion" ? (
        <PayoutSheet mode={hoja === "liberacion" ? "release" : "payout"} cesion={cesionDe(i)} today={hoy} busy={guardando} error={null} onClose={cierra}
          onSave={(a) => void guardar({ k: "liquidar", modo: hoja === "liberacion" ? "liberacion" : "liquidacion", cesionId: i.cesion_id, fecha: a.paid_on, recibido: a.amount_received, ...(a.retained_amount ? { retenido: a.retained_amount } : {}), comprobante: a.file ?? null }, { alTerminar: cierra })} />
      ) : null}
      {quitando ? (
        <ConfirmDialog title={`Quitar ${NOMBRE(quitando).toLowerCase()} de la factura ${i.factura}`} lines={[`${fmtDate(quitando.fecha)} · ${moneyText(quitando.monto, { base: "con_iva" })}`, "Queda anotado quién lo quitó y por qué. «Deshacer» lo vuelve a anotar."]} requireReason reasonMax={500} confirmLabel="Quitar"
          onCancel={() => setQuitando(null)} onConfirm={(motivo) => { const l = quitando; setQuitando(null); void guardar({ k: "liquidacion_quitar", cesionId: i.cesion_id, liquidacion: l, motivo }); }} />
      ) : null}
      {hoja === "deshacer" ? (
        <ConfirmDialog title={`Deshacer la cesión de la factura ${i.factura}`} lines={[tiene ? "Esta cesión tiene depósitos anotados: quítalos primero (✕) y vuelve a intentarlo." : "La factura vuelve a ser una factura normal que paga el cliente. Queda anotado quién la deshizo y por qué. «Deshacer» la cede otra vez con los mismos datos (los archivos de la cesión no se llevan)."]} requireReason reasonMax={500} confirmLabel="Deshacer la cesión"
          onCancel={cierra} onConfirm={(motivo) => { void guardar({ k: "cesion_deshacer", cesionId: i.cesion_id, motivo }, { alTerminar: cierra }); }} />
      ) : null}
    </div>
  );
}

/** The alerts of a ceded invoice, each with what to do (the old tool's own wording). */
export function AlertasCesion({ i }: { i: Financiamiento }) {
  const a = cesionAlerts(i.alertas);
  if (!a.length) return null;
  return <div className="mt-2 space-y-1">{a.map((x) => <p key={x.key} className="rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-xs text-ink"><b>{x.text}</b> {x.fix}</p>)}</div>;
}

/** «Ceder a financiamiento de factura (factoring)»: an invoice that is not ceded yet; the deposit is recorded later. */
export function CederFactura({ f, quiet = true }: { f: FacturaVentaFila; quiet?: boolean }) {
  const { S, guardar, guardando } = usePanel();
  const [abierta, setAbierta] = useState(false);
  if (f.folio == null || f.cedida || f.tipo === 61 || f.tipo === 56 || f.saldo <= 0) return null;
  return (
    <>
      <Button variant={quiet ? "quiet" : "secondary"} disabled={guardando} aria-label={`Ceder la factura ${f.folio} a una financiera (factoring)`} onClick={() => setAbierta(true)}>Ceder (sin depósito aún)</Button>
      {abierta ? <CederSheet total={f.total_con_iva} today={S.meta.fecha_datos} busy={guardando} error={null} onClose={() => setAbierta(false)}
        onSave={(a) => void guardar({ k: "ceder", folio: f.folio!, fecha: a.ceded_on, factora: a.factor_name, ...(a.factor_rut ? { factoraRut: a.factor_rut } : {}), ...(a.amount_ceded ? { monto: a.amount_ceded } : {}) }, { alTerminar: () => setAbierta(false) })} /> : null}
    </>
  );
}

type Edicion = { id: string; fecha: string; monto: number };

/** The client's payments of one invoice: correct the day or amount, take one off, or say it was really the financing company's deposit. */
export function PagosDeFactura({ f }: { f: FacturaVentaFila }) {
  const { S, guardar, guardando } = usePanel();
  const [edita, setEdita] = useState<Edicion | null>(null);
  const [quita, setQuita] = useState<NonNullable<FacturaVentaFila["pagos"]>[number] | null>(null);
  const [convierte, setConvierte] = useState<NonNullable<FacturaVentaFila["pagos"]>[number] | null>(null);
  const pagos = f.pagos ?? [];
  if (f.folio == null || !pagos.length) return null;
  const folio = f.folio;
  return (
    <section aria-label={`Cobros anotados de la factura ${folio}`} className="space-y-1.5 rounded-lg border border-line bg-canvas-sunken p-3 text-[13px]">
      <h3 className="text-xs font-semibold text-ink-muted">{f.cedida ? "Cobros del cliente anotados (no cuentan: la factura está cedida)" : "Cobros anotados de esta factura"}</h3>
      <ul className="divide-y divide-line">
        {pagos.map((p) => (
          <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-1.5">
            <span>{fmtDate(p.fecha)} · <Monto clp={p.monto} base="con_iva" /></span>
            <span className="flex flex-wrap gap-1">
              {f.cedida && p.posible_liquidacion ? <Button variant="secondary" disabled={guardando} onClick={() => setConvierte(p)}>Es la liquidación del factoring</Button> : null}
              {!f.cedida ? <Button variant="quiet" disabled={guardando} aria-label={`Corregir el cobro del ${fmtDate(p.fecha)} de la factura ${folio}`} onClick={() => setEdita({ id: p.id, fecha: p.fecha, monto: p.monto })}>Corregir</Button> : null}
              <Button variant="quiet" disabled={guardando} aria-label={`Quitar el cobro del ${fmtDate(p.fecha)} de la factura ${folio}`} onClick={() => setQuita(p)}>✕ Quitar</Button>
            </span>
          </li>
        ))}
      </ul>
      {edita ? <CorregirCobro folio={folio} tope={f.total_con_iva} e={edita} hoy={S.meta.fecha_datos} guardando={guardando} onClose={() => setEdita(null)}
        onSave={(fecha, monto) => void guardar({ k: "cobro_corregir", folio, pagoId: edita.id, fecha, monto }, { alTerminar: () => setEdita(null) })} /> : null}
      {quita ? <ConfirmDialog title={`Quitar el cobro de la factura ${folio}`} lines={[`${fmtDate(quita.fecha)} · ${moneyText(quita.monto, { base: "con_iva" })}`, "Quítalo solo si se anotó por error. Queda en el Registro con tu motivo; «Deshacer» lo vuelve a anotar."]} requireReason reasonMax={500} confirmLabel="Quitar el cobro"
        onCancel={() => setQuita(null)} onConfirm={(motivo) => { const p = quita; setQuita(null); void guardar({ k: "cobro_quitar", folio, pagoId: p.id, motivo }); }} /> : null}
      {convierte ? <ConfirmDialog title={`Este cobro es la liquidación de la factura ${folio}`} lines={[`${fmtDate(convierte.fecha)} · ${moneyText(convierte.monto, { base: "con_iva" })}`, "Se quita de los cobros del cliente y queda como liquidación de la financiera. No hay «Deshacer» automático: para volver atrás se quita esa liquidación (✕)."]} confirmLabel="Sí, es la liquidación"
        onCancel={() => setConvierte(null)} onConfirm={() => { const p = convierte; setConvierte(null); void guardar({ k: "cobro_convertir", folio, pagoId: p.id }); }} /> : null}
    </section>
  );
}

function CorregirCobro({ folio, tope, e, hoy, guardando, onSave, onClose }: { folio: number; tope: number; e: Edicion; hoy: string; guardando: boolean; onSave: (fecha: string, monto: number) => void; onClose: () => void }) {
  const [fecha, setFecha] = useState(e.fecha);
  const [monto, setMonto] = useState(e.monto);
  const [error, setError] = useState<string | null>(null);
  const chequeo = useChequeoFechas();
  const enviar = () => {
    const mal = chequeo.problema();
    if (mal) return setError(mal);
    if (!fecha) return setError("Escribe el día del cobro.");
    if (fecha > hoy) return setError("Ese día todavía no ha llegado.");
    if (!(monto > 0)) return setError("Escribe el monto en pesos.");
    if (monto > tope) return setError(`Pasa del total de la factura (${moneyText(tope, { base: "con_iva" })}).`);
    setError(null);
    onSave(fecha, monto);
  };
  return (
    <Hoja titulo={`Corregir el cobro de la factura ${folio}`} subtitulo="Se anota el cobro correcto y se quita el equivocado: queda todo en el Registro." onClose={onClose} onSubmit={enviar} guardando={guardando} error={error}>
      <Campo label="Día del cobro" htmlFor="cc-dia"><FechaInput id="cc-dia" label="Día del cobro" value={fecha} onChange={setFecha} hoy={hoy} {...chequeo.fecha("cc-dia")} /></Campo>
      <Campo label="Monto cobrado, con IVA" htmlFor="cc-monto"><MontoInput id="cc-monto" label="Monto cobrado, con IVA" value={monto} onChange={setMonto} /></Campo>
    </Hoja>
  );
}
