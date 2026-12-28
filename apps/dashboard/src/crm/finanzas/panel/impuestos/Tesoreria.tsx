/** «Deuda con Tesorería»: the agreements a person typed (each with its instalments: paid / late / left), the giros they cover, and the giro with no agreement. */
import { useState } from "react";
import { Badge, Button, ConfirmDialog, fmtDate, Panel } from "../../../ui";
import { daysBetween, periodText } from "../../nueva/impuestosCalc";
import { Archivos } from "../docs/Archivos";
import { Fuente } from "../kit/Fuente";
import { Monto } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import { usePanel } from "../shell/store";
import type { PanelSnapshot } from "../snapshot/types";
import { ConvenioSheet } from "./ConvenioSheet";
import { TotalesTesoreria } from "./TotalesTesoreria";
import type { Convenio, Giro } from "./tipos";

/** Instalments paid, late and left of one agreement (the API counts them). */
export function cuotasDe(c: Convenio): { pagadas: number; atrasadas: number; faltan: number } {
  return { pagadas: c.pagadas, atrasadas: c.atrasadas, faltan: c.por_pagar };
}

const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`;

/** The bar says it in words too (`role="img"` + label, and the legend under it). */
export function BarraConvenio({ c }: { c: Convenio }) {
  const d = cuotasDe(c);
  const texto = `${plural(d.pagadas, "cuota pagada", "cuotas pagadas")}, ${plural(d.atrasadas, "atrasada", "atrasadas")}, ${d.faltan} por pagar`;
  const { registrarAbrir, guardar, guardando, S } = usePanel();
  const sig = c.cuotas.find((q) => q.estado !== "pagada");
  const [noPaga, setNoPaga] = useState<Convenio["cuotas"][number] | null>(null);
  const [quita, setQuita] = useState(false);
  return (
    <div className="space-y-1.5 rounded-lg border border-line px-3 py-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2 text-[13px]"><b className="text-ink">Convenio {c.resolucion}</b><span className="tabular-nums text-ink-muted">{c.cuota !== null ? <>la próxima cuota es de <Monto clp={c.cuota} /></> : "todas pagadas"}{c.con_condonacion ? " · con condonación" : ""}</span></div>
      <div role="img" aria-label={texto} className="flex h-2.5 gap-0.5 overflow-hidden rounded-full bg-canvas-sunken">
        {d.pagadas ? <span className="bg-ink" style={{ flexGrow: d.pagadas }} /> : null}
        {d.atrasadas ? <span className="bg-bad" style={{ flexGrow: d.atrasadas }} /> : null}
        {d.faltan ? <span className="bg-line-strong" style={{ flexGrow: d.faltan }} /> : null}
      </div>
      <p className="text-[12px] text-ink-muted">
        {plural(d.pagadas, "pagada", "pagadas")} · <span className={d.atrasadas ? "font-semibold text-bad" : ""}>{plural(d.atrasadas, "atrasada", "atrasadas")}</span> · {d.faltan} por pagar{c.ultima ? `, la última el ${fmtDate(c.ultima)}` : ""}. Total del convenio <Monto clp={c.total_clp} /> (lo que Tesorería liquidó al acordarlo), giros {c.giros.join(", ")}.
      </p>
      {c.caducidad ? (
        <p role="alert" className="rounded-md border border-bad/40 bg-bad-bg px-2.5 py-1.5 text-[12px] text-ink">
          <b>{c.caducidad.nivel === "caducado" ? "Este convenio puede haber caducado. " : "Cuidado: puede caducar. "}</b>{c.caducidad.texto} <span className="text-ink-muted">{c.caducidad.nota}</span>
        </p>
      ) : null}
      <div className="flex flex-wrap items-center gap-2">
        {sig ? <Button variant="secondary" onClick={() => registrarAbrir({ tipo: "impuesto", eventoId: `cuota:${sig.id}`, fecha: sig.vence, monto: sig.monto })}>Anotar el pago de la cuota {sig.numero}</Button> : null}
        <Button variant="quiet" disabled={guardando} onClick={() => setQuita(true)} title={d.pagadas ? "Antes hay que desmarcar las cuotas pagadas" : undefined}>Quitar este convenio</Button>
      </div>
      <Plegable titulo={`Las ${c.cuotas.length} cuotas`}>
        <ol aria-label={`Cuotas del convenio ${c.resolucion}`} className="divide-y divide-line text-[12px]">
          {c.cuotas.map((q) => (
            <li key={q.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-1">
              <span className="w-6 text-right tabular-nums text-ink-muted">{q.numero}</span>
              <span className="w-24 tabular-nums">{fmtDate(q.vence)}</span>
              <span className="w-24 text-right tabular-nums"><Monto clp={q.monto} /></span>
              {q.estado === "pagada" ? <><Badge tone="good">pagada el {q.pagada_el ? fmtDate(q.pagada_el) : "—"}</Badge><Button variant="quiet" disabled={guardando} onClick={() => setNoPaga(q)} aria-label={`La cuota ${q.numero} no estaba pagada`}>No estaba pagada</Button></>
                : <><Badge tone={q.estado === "atrasada" ? "bad" : "neutral"}>{q.estado === "atrasada" ? "atrasada" : "por pagar"}</Badge><Button variant="quiet" onClick={() => registrarAbrir({ tipo: "impuesto", eventoId: `cuota:${q.id}`, fecha: q.vence, monto: q.monto })} aria-label={`Anotar el pago de la cuota ${q.numero}`}>Pagada</Button></>}
            </li>
          ))}
        </ol>
      </Plegable>
      {noPaga ? <ConfirmDialog title={`La cuota ${noPaga.numero} no estaba pagada`} lines={[`Convenio ${c.resolucion} · pagada el ${noPaga.pagada_el ? fmtDate(noPaga.pagada_el) : "—"}`, "Queda en el Registro con tu motivo. «Deshacer» la vuelve a marcar como pagada."]} requireReason reasonMax={500} confirmLabel="Quitar el pago"
        onCancel={() => setNoPaga(null)} onConfirm={(motivo) => { const q = noPaga; setNoPaga(null); void guardar({ k: "cuota_no_pagada", id: q.id, version: q.version, numero: q.numero, fecha: q.pagada_el ?? S.meta.fecha_datos, monto: q.pagado ?? q.monto, motivo }); }} /> : null}
      {quita ? <ConfirmDialog title={`Quitar el convenio ${c.resolucion}`} lines={[`${plural(c.cuotas.length, "cuota", "cuotas")} · total ${c.total_clp.toLocaleString("es-CL")} pesos · giros ${c.giros.join(", ")}`, "La fila no se borra: queda en el Registro con tu motivo. No se puede quitar mientras haya una cuota marcada como pagada. «Deshacer» lo vuelve a anotar con las mismas cuotas."]} requireReason reasonMax={500} confirmLabel="Quitar el convenio"
        onCancel={() => setQuita(false)} onConfirm={(motivo) => { setQuita(false); void guardar({ k: "convenio_quitar", id: c.id, motivo }); }} /> : null}
    </div>
  );
}

export function Tesoreria({ S }: { S: PanelSnapshot }) {
  const [anotando, setAnotando] = useState(false);
  const [leyendo, setLeyendo] = useState(false);
  const I = S.impuestos, sin = I.giro_sin_convenio, hoy = S.calendario.hoy, giros = I.giros as Giro[];
  const giroSin = sin ? giros.find((g) => g.folio === sin.folio) : undefined;
  return (
    <Panel title="Deuda con Tesorería" note="convenios de pago de los giros de IVA" bodyClassName="space-y-2.5 p-3">
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto min-w-[14rem] flex-1 text-[13px] text-ink-muted">{I.convenios.length ? `${plural(I.convenios.length, "convenio anotado", "convenios anotados")}. Las cuotas son las que se anotaron; la deuda con recargos es la que dice Tesorería.` : I.convenios_falta ?? "Todavía no hay convenios anotados."}</p>
        <Button variant="secondary" onClick={() => setLeyendo(true)}>Anotar lo que dice Tesorería</Button>
        <Button variant="secondary" onClick={() => setAnotando(true)}>Anotar un convenio</Button>
      </div>
      {I.deuda_tgr ? (
        <p role="note" className="rounded-md border border-line bg-canvas-sunken px-3 py-1.5 text-[13px] text-ink">
          Total con recargos según Tesorería al {fmtDate(I.deuda_tgr.leido_el ?? S.meta.fecha_datos)}: <b className="tabular-nums"><Monto clp={I.deuda_tgr.total_con_recargos} /></b>
          {I.deuda_tgr.saldo_sii !== undefined ? <> (el SII muestra <Monto clp={I.deuda_tgr.saldo_sii} /> sin recargos)</> : null}
          {I.deuda_tgr.giros_leidos !== undefined && I.deuda_tgr.giros_total !== undefined && I.deuda_tgr.giros_leidos < I.deuda_tgr.giros_total ? ` · solo ${I.deuda_tgr.giros_leidos} de ${I.deuda_tgr.giros_total} giros tienen esa lectura` : ""}.
          {" "}Hoy la caja está con Sebastián.
          {I.deuda_tgr.nota ? <span className="mt-0.5 block text-[12px] text-ink-muted">{I.deuda_tgr.nota}</span> : null}
        </p>
      ) : null}
      {I.convenios.map((c) => <BarraConvenio key={c.id} c={c} />)}
      {giros.map((g) => {
        const cs = I.convenios.filter((c) => c.giros.includes(g.folio));
        return (
          <section key={g.id} aria-label={`Giro de IVA de ${periodText(g.periodo)}`} className="space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="text-[13px] font-semibold text-ink">Giro de IVA de {periodText(g.periodo)}</h3>
              <Badge tone={g.vencido ? "bad" : "neutral"}>{g.vencido ? "vencido" : "por vencer"}</Badge>
              {cs.length ? <Badge tone="good">convenio {cs.map((c) => c.resolucion).join(", ")}</Badge>
                : g.estado_convenio === "sin_convenio" ? <Badge tone="warn">sin convenio (Tesorería, {fmtDate(g.tgr_leido_el ?? S.meta.fecha_datos)})</Badge>
                  : <Badge tone="neutral">sin lectura de Tesorería</Badge>}
              <Archivos titulo={`Giro N.º ${g.folio}`} sujeto={{ tipo: "tax_giro", id: g.id }} docs={g.documents} tipo="otro" />
            </div>
            <p className="text-[12px] text-ink-muted">N.º {g.folio} · emitido el {fmtDate(g.emitido)} · {g.vencido ? "venció" : "vence"} el {fmtDate(g.vence)} · estado en el SII: {g.estado} · saldo en el SII <Monto clp={g.saldo_sii} base="iva" />{g.sii_leido_el ? ` (visto el ${fmtDate(g.sii_leido_el)})` : ""}
              {g.total_con_recargos_tgr !== null ? <> · <b>total con recargos según Tesorería al {fmtDate(g.tgr_leido_el ?? S.meta.fecha_datos)}: <Monto clp={g.total_con_recargos_tgr} /></b></> : <> · sin lectura de Tesorería: no sabemos el total con recargos ni si hay convenio</>}</p>
            {cs.length > 1 ? <p className="text-[12px] text-ink-muted">Dos convenios cubren este giro: los {cs.length} figuran en Tesorería; el saldo que cobra Tesorería es uno solo.</p> : null}
          </section>
        );
      })}
      {sin ? (
        <section aria-label="Giro sin convenio" className="space-y-0.5 rounded-lg border border-bad/40 bg-bad-bg px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[13px] font-semibold text-ink">Giro sin convenio{giroSin ? `: IVA de ${periodText(giroSin.periodo)}` : ""}</h3><Badge tone="bad">vencido</Badge></div>
          <p className="text-[13px] text-ink">N.º {sin.folio}: <b className="tabular-nums"><Monto clp={sin.saldo_sii} base="iva" /></b> en el SII{sin.total_tgr !== null ? <> y <b><Monto clp={sin.total_tgr} /></b> con recargos según Tesorería{sin.tgr_leido_el ? ` al ${fmtDate(sin.tgr_leido_el)}` : ""}</> : null}. Vencido desde el {fmtDate(sin.vencido_desde)}, hace {daysBetween(sin.vencido_desde, hoy)} días, y Tesorería no lo tiene en ningún convenio. Si desde entonces se hizo uno, usa «Anotar un convenio».</p>
          <Fuente>{sin.fuente}</Fuente>
        </section>
      ) : null}
      {(I.giros_sin_lectura ?? []).map((x) => (
        <section key={x.folio} aria-label={`Giro ${x.folio} sin lectura de Tesorería`} className="space-y-0.5 rounded-lg border border-warn/40 bg-warn-bg px-3 py-2">
          <div className="flex flex-wrap items-center justify-between gap-2"><h3 className="text-[13px] font-semibold text-ink">Giro {x.folio}: no sabemos si tiene convenio</h3><Badge tone="warn">vencido</Badge></div>
          <p className="text-[13px] text-ink">Vencido desde el {fmtDate(x.vencido_desde)}. Saldo en el SII <Monto clp={x.saldo_sii} base="iva" /> (sin recargos){x.sii_leido_el ? `, visto el ${fmtDate(x.sii_leido_el)}` : ""}. Nadie ha leído la Tesorería para este giro.</p>
        </section>
      ))}
      {anotando ? <ConvenioSheet onClose={() => setAnotando(false)} /> : null}
      {leyendo ? <TotalesTesoreria onClose={() => setLeyendo(false)} /> : null}
    </Panel>
  );
}
