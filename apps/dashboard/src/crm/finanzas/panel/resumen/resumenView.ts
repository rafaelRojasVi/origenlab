/**
 * Pure rules of the «Resumen» tab: what the partner lines list, the alerts of «Ojo esta semana», the
 * inbox «Por registrar» (derived from the snapshot on every render, never stored). No React, no clock: «today» is
 * `S.meta.fecha_datos`. Saving is `guardar(accion)` in the store, never here.
 */
import { daysBetween } from "../../nueva/impuestosCalc";
import { moneyText } from "../kit/Monto";
import { facturasParaLigar } from "../registrar/formulario";
import type { Accion as AccionPanel } from "../shell/acciones";
import type { Iso, MovimientoSocio, PanelSnapshot, PanelTab, RegistrarPreset, Socio, Venta } from "../snapshot/types";

export const LINES = 5;
export const SHOW = 3;
const MONTHS_LONG = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const SHORT = ["ene", "feb", "mar", "abr", "may", "jun", "jul", "ago", "sep", "oct", "nov", "dic"];

/** «15 dic» (no year: the books start in December 2026). */
export const dia = (iso: Iso): string => `${Number(iso.slice(8, 10))} ${SHORT[Number(iso.slice(5, 7)) - 1]}`;
const mes = (iso: Iso): string => MONTHS_LONG[Number(iso.slice(5, 7)) - 1];

/** «en 6 días», «mañana», «hoy», «hace 3 días». */
export function relativo(iso: Iso, hoy: Iso): string {
  const n = daysBetween(hoy, iso);
  if (n === 0) return "hoy";
  if (n === 1) return "mañana";
  if (n === -1) return "ayer";
  return n > 0 ? `en ${n} días` : `hace ${-n} días`;
}

/** The client as a person reads it: no e-mail tail, no «(particular)». */
export const quien = (c: string): string => c.replace(/@[^\s)]+/, "").replace(/\s*\(particular\)/, "");

/** The cost is still unknown on some line: the sale's profit is provisional. */
export const incompleta = (v: Venta): boolean => v.costo.lineas.some((l) => (l.neto as number | null) == null);

/** The case UUID of a sale given by its short id or its UUID; `null` when it is not in the snapshot. */
export const casoUuid = (S: PanelSnapshot, caso: string | null): string | null => (caso ? (S.ventas.find((v) => v.id === caso || v.caso_id === caso)?.caso_id ?? null) : null);

/** Open sales, in snapshot order. */
export const ventasAbiertas = (S: PanelSnapshot): Venta[] => S.ventas.filter((v) => v.grupo === "abierta");

/** Sales that give this partner something (`ganado` already collected, `con_el_saldo` still to come), biggest first. */
export function ventasDeSocio(S: PanelSnapshot, socio: Socio, campo: "ganado" | "con_el_saldo"): Venta[] {
  const monto = (v: Venta) => v.por_socio[socio][campo] ?? 0;
  return S.ventas.filter((v) => monto(v) > 0).sort((a, b) => monto(b) - monto(a));
}

/** Partner transfers of one kind that count in the figures, newest first. */
export const traspasosDe = (S: PanelSnapshot, tipo: MovimientoSocio["tipo"]): MovimientoSocio[] =>
  S.movimientos.socios.filter((x) => x.tipo === tipo && x.cuenta_en_las_cifras).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));

/** Rule: the OTHER partner confirms; the API says who (`confirma`). Sebastián's entrega → Tatiana; an adelanto or a devolución → Sebastián. */
export const quienConfirma = (x: Pick<MovimientoSocio, "tipo" | "confirma">): "Tatiana" | "Sebastián" => ((x.confirma ?? (x.tipo === "entrega" ? "tatiana" : "sebastian")) === "tatiana" ? "Tatiana" : "Sebastián");

const TIPO_TEXTO: Record<string, string> = { entrega: "entrega", te_volvio: "devolución", retiro: "adelanto", aporte: "aporte" };
export const textoTraspaso = (x: Pick<MovimientoSocio, "tipo">): string => TIPO_TEXTO[x.tipo] ?? x.tipo;

export const porConfirmar = (S: PanelSnapshot): MovimientoSocio[] => S.movimientos.socios.filter((x) => x.estado === "por_confirmar");

/* ───────────── «Ojo esta semana»: at most seven alerts ───────────── */

export type AlertaDestino = PanelTab | "calendario";
export interface Alerta {
  id: string;
  texto: string;
  sub?: string;
  monto?: string;
  destino: AlertaDestino;
  enlace: string;
  /** The buttons that settle it on the spot (only when the action exists and nothing has to be chosen first). */
  resuelve?: Array<{ etiqueta: string; aria: string; accion: AccionPanel }>;
}

const MAX_ALERTAS = 7;
const sinEstimado = (n: number) => moneyText(n, { estimado: true });

export function alertas(S: PanelSnapshot): Alerta[] {
  const C = S.calendario;
  const hoy = C.hoy;
  const A: Alerta[] = [];
  const F = C.pronostico;
  if (C.primer_deficit) {
    const d = C.primer_deficit;
    A.push({ id: "deficit", texto: `La caja de la empresa baja de cero el ${dia(d.fecha)} (${relativo(d.fecha, hoy)})`, monto: sinEstimado(d.monto), destino: "calendario", enlace: "Ver el calendario" });
  } else if (F && F.punto_mas_bajo_pagando_lo_vencido < 0) {
    A.push({ id: "deficit", texto: "Si se paga lo vencido, la caja de la empresa queda bajo cero", sub: `Lo vencido: ${F.vencido_texto}. ${F.nota}.`, monto: `${sinEstimado(F.punto_mas_bajo_pagando_lo_vencido)} en el punto más bajo`, destino: "calendario", enlace: "Ver el calendario" });
  }
  const g = S.impuestos.giro_sin_convenio;
  if (g) A.push({ id: "giro", texto: `Giro de IVA vencido el ${dia(g.vencido_desde)}: Tesorería no lo tiene en ningún convenio${g.tgr_leido_el ? ` (leída el ${dia(g.tgr_leido_el)})` : ""}`, sub: `Giro ${g.folio}. Saldo del SII ${moneyText(g.saldo_sii)}. Fuente: ${g.fuente}.`, monto: g.total_tgr !== null ? `${moneyText(g.total_tgr)} con recargos, según Tesorería` : undefined, destino: "impuestos", enlace: "Ver Impuestos" });
  const sl = S.impuestos.giros_sin_lectura ?? [];
  if (sl.length) A.push({ id: "giro-sin-lectura", texto: `${sl.length === 1 ? "Un giro de IVA vencido" : `${sl.length} giros de IVA vencidos`} sin lectura de Tesorería: no sabemos si ${sl.length === 1 ? "tiene" : "tienen"} convenio`, sub: sl.map((x) => `Giro ${x.folio}: saldo del SII ${moneyText(x.saldo_sii)}${x.sii_leido_el ? `, visto en el SII el ${dia(x.sii_leido_el)}` : ""}`).join(". ") + ".", destino: "impuestos", enlace: "Ver Impuestos" });
  const fiscales = S.impuestos.alertas_fiscales ?? [];
  for (const a of fiscales.filter((x) => x.tipo === "convenio")) A.push({ id: a.id, texto: a.titulo, sub: [a.texto, ...a.detalle].join(" "), monto: a.monto ? `${moneyText(a.monto)} atrasados` : undefined, destino: "impuestos", enlace: "Ver Impuestos" });
  const primera = C.eventos.filter((e) => e.tipo === "cuota_convenio_tgr" && e.fecha && e.fecha >= hoy).sort((a, b) => ((a.fecha ?? "") < (b.fecha ?? "") ? -1 : 1))[0];
  if (primera?.fecha) {
    const delDia = C.eventos.filter((e) => e.tipo === "cuota_convenio_tgr" && e.fecha === primera.fecha);
    A.push({ id: "cuota", texto: `${delDia.length === 1 ? "Cuota" : `${delDia.length} cuotas`} de convenio con Tesorería el ${dia(primera.fecha)} (${relativo(primera.fecha, hoy)})`, sub: delDia.map((e) => e.texto).join(". ") + `. Fuente: ${primera.fuente}.`, monto: moneyText(delDia.reduce((a, e) => a + (e.monto ?? 0), 0)), destino: "impuestos", enlace: "Ver Impuestos" });
  }
  for (const a of fiscales.filter((x) => x.tipo === "cierre_de_ano" || x.tipo === "renta")) {
    A.push({ id: a.id, texto: a.titulo, sub: [a.texto, ...a.detalle, `Fuente: ${a.fuente}.`].join(" "), monto: a.monto ? `${moneyText(a.monto, { estimado: a.estimado })} ${a.base === "neto" ? "neto" : ""}`.trim() : undefined, destino: "impuestos", enlace: "Ver Impuestos" });
  }
  const sg = S.movimientos.alertas ?? [];
  if (sg.length) A.push({ id: "seba-gasto", texto: "Plata de Sebastián en un gasto de la empresa (debería pagar un caso)", sub: `${sg.map((a) => `${a.texto}: ${moneyText(a.monto)} (${a.explicacion})`).join(". ")}. Un gasto de la empresa baja la ganancia de los dos; lo que Sebastián paga para una venta es su capital y se le devuelve.`, monto: moneyText(sg.reduce((t, a) => t + a.monto, 0)), destino: "movimientos", enlace: "Ver Movimientos" });
  const rv = S.salidas.reviews ?? [];
  if (rv.length) A.push({ id: "misma-compra", texto: `${rv.length === 1 ? "Una compra espera tu decisión" : `${rv.length} compras esperan tu decisión`}: ¿misma compra o compras distintas?`, sub: rv.map((r) => `${r.supplier}: pedido de ${moneyText(r.order_total)} y factura ${r.folio ?? "del SII"} de ${moneyText(r.document_total)}`).join(". ") + ". Si es la misma compra el costo de la venta usa la factura; si no, cuentan las dos. Se decide aquí o en la fila, en Movimientos.", destino: "movimientos", enlace: "Ver Movimientos",
    resuelve: rv.length === 1 ? [{ etiqueta: "Es la misma compra", aria: `Es la misma compra: ${rv[0].supplier}`, accion: { k: "compra_enlace", pedidoId: rv[0].order_id, documentoId: rv[0].purchase_document_id, tipo: "factura" } }, { etiqueta: "Son compras distintas", aria: `Son compras distintas: ${rv[0].supplier}`, accion: { k: "compra_enlace", pedidoId: rv[0].order_id, documentoId: rv[0].purchase_document_id, tipo: "distinta" } }] : undefined });
  const ap = C.aporte_sebastian;
  if (ap && ap.total > 0) {
    const meses = [...new Set(ap.items.filter((x) => x.fecha).map((x) => mes(x.fecha as Iso)))];
    const cuando = !meses.length ? "en las próximas semanas" : meses.length === 1 ? `en ${meses[0]}` : `entre ${meses[0]} y ${meses[meses.length - 1]}`;
    const con = ap.total_con_fecha;
    const sin = ap.total - con;
    const texto = `Sebastián tiene que poner ${moneyText(ap.total, { estimado: true })} para las importaciones`;
    const reparto = con > 0 ? `${moneyText(con, { estimado: true })} ${cuando}${sin > 0 ? ` y ${moneyText(sin, { estimado: true })} sin día todavía` : ""}` : `${moneyText(ap.total, { estimado: true })} sin día todavía`;
    const iva = ap.items.some((x) => /iva/i.test(x.texto));
    A.push({ id: "aporte", texto, sub: [reparto + ".", iva ? "Incluye el IVA de importación, que vuelve después." : "Neto.", ap.nota].filter(Boolean).join(" "), destino: "ventas", enlace: "Ver Ventas" });
  }
  const fv = C.atrasados.filter((e) => e.tipo === "factoring_vence");
  if (fv.length) {
    const folios = fv.map((e) => /factura (\d+)/.exec(e.texto)?.[1] ?? "?").join(", ");
    A.push({ id: "factoring", texto: `${fv.length} ${fv.length === 1 ? "factura financiada ya venció" : "facturas financiadas ya vencieron"}`, sub: `Financiamiento de factura (factoring), ${fv.length === 1 ? "factura" : "facturas"} ${folios}: no sabemos si el cliente pagó a la financiera.`, monto: `${moneyText(fv.reduce((s, e) => s + (e.monto ?? 0), 0), { base: "con_iva" })}`, destino: "papeles", enlace: "Ver Papeles" });
  }
  return A.slice(0, MAX_ALERTAS);
}

/* ───────────── «Por registrar»: proposals derived from the snapshot ───────────── */

export type Accion =
  | { tipo: "confirmar"; mv: MovimientoSocio }
  | { tipo: "anotar"; preset: RegistrarPreset }
  | { tipo: "ligar"; casoId: string; folio: number }
  | { tipo: "ir"; tab: PanelTab; id?: string | null; texto: string };

export interface Propuesta {
  id: string;
  rank: number;
  monto: number;
  etiqueta: string;
  tono: "warn" | "info" | "neutral";
  antes: string;
  negrita: string;
  despues: string;
  sub: string;
  tip?: string;
  accion: Accion;
}


function frase(x: MovimientoSocio): Pick<Propuesta, "antes" | "negrita" | "despues"> {
  const fecha = dia(x.fecha);
  const negrita = x.tipo === "entrega" ? `Entrega: Sebastián puso ${moneyText(x.monto)}` : x.tipo === "te_volvio" ? `Devolución a Sebastián de ${moneyText(x.monto)}` : `Adelanto de Tatiana de ${moneyText(x.monto)}`;
  return { antes: "", negrita, despues: ` el ${fecha}. ¿${quienConfirma(x)} lo confirma?` };
}

const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** «F29 de noviembre …» → "2026-11" (the latest such month not after the data date), so «Anotar» opens that month's F29. */
function periodoDe(texto: string, hoy: string): string | undefined {
  const m = MESES.findIndex((x) => new RegExp(`\\bde ${x}\\b`, "i").test(texto));
  if (m < 0) return undefined;
  const año = Number(hoy.slice(0, 4)) - (m + 1 > Number(hoy.slice(5, 7)) ? 1 : 0);
  return `${año}-${String(m + 1).padStart(2, "0")}`;
}

export function propuestas(S: PanelSnapshot, ocultas: ReadonlySet<string>): Propuesta[] {
  const L: Propuesta[] = [];
  for (const p of S.pendientes) {
    if (!p.bloquea_cifras || p.tipo === "plata") continue;
    const tarea = p.tipo === "costo";
    const ventaId = casoUuid(S, p.caso);
    L.push({
      id: `pen-${p.id}`, rank: tarea ? 4 : 0, monto: 0, etiqueta: "Falta", tono: "warn", antes: "", negrita: "", despues: p.texto,
      sub: `${p.fuente ? `Fuente: ${p.fuente}. ` : ""}Cambia las cifras hasta que se haga.`,
      accion: tarea ? { tipo: "ir", tab: "ventas", id: ventaId, texto: "Ver la venta" } : { tipo: "anotar", preset: { ...(p.tipo === "impuesto" ? { tipo: "impuesto" as const, periodo: periodoDe(p.texto, S.meta.fecha_datos) } : {}), ...(ventaId ? { ventaId } : {}) } },
    });
  }
  for (const x of porConfirmar(S)) L.push({ id: `tr-${x.id}`, rank: 1, monto: x.monto, etiqueta: "Traspaso", tono: "info", ...frase(x), sub: "", tip: x.notas ?? undefined, accion: { tipo: "confirmar", mv: x } });
  for (const f of S.facturas.por_emitir.filter((f) => f.falta_facturar_con_iva > 0)) {
    const seguida = f.ya_facturado_con_iva > 0;
    L.push({
      id: `fa-${f.caso}`, rank: 2, monto: f.falta_facturar_con_iva, etiqueta: "Factura", tono: "neutral",
      antes: `Falta emitir ${seguida ? "otra factura" : "la factura"} de `, negrita: quien(f.cliente), despues: `: ${moneyText(f.falta_facturar_con_iva, { base: "con_iva" })}.`, sub: "",
      tip: `${f.cotizacion ? `Cotización ${f.cotizacion}` : "Sin cotización"}${seguida ? `; ya se facturaron ${moneyText(f.ya_facturado_con_iva)} de ${moneyText(f.venta_con_iva)}` : ""}. Se emite según la entrega.`,
      accion: { tipo: "ir", tab: "papeles", texto: "Ver en Papeles" },
    });
  }
  for (const v of S.ventas) {
    const f = facturasParaLigar(v)[0];
    if (!v.anticipo || !f) continue;
    L.push({
      id: `ant-${v.caso_id}`, rank: 2, monto: v.anticipo.clp, etiqueta: "Anticipo", tono: "neutral",
      antes: "El anticipo de ", negrita: `${quien(v.cliente)}: ${moneyText(v.anticipo.clp, { base: "con_iva" })}`, despues: ` está suelto y la factura ${f.folio} aún lo cuenta por cobrar. Si es la misma plata, ligarlo.`, sub: "",
      tip: "Si el cliente ya pagó el resto sobre la factura, el anticipo es plata distinta y no se liga. Se puede deshacer.",
      accion: { tipo: "ligar", casoId: v.caso_id, folio: f.folio },
    });
  }
  const sin = S.movimientos.socios.filter((x) => x.estado !== "quitada" && !x.comprobante).length;
  if (sin) L.push({ id: "comp", rank: 3, monto: 0, etiqueta: "Papel", tono: "neutral", antes: "Faltan los comprobantes de ", negrita: `${sin} ${sin === 1 ? "traspaso" : "traspasos"}`, despues: ".", sub: "", tip: "Con comprobante pasan de «por confirmar» a «real».", accion: { tipo: "ir", tab: "movimientos", texto: "Ver en Movimientos" } });
  return L.filter((p) => !ocultas.has(p.id)).sort((a, b) => a.rank - b.rank || b.monto - a.monto);
}

/** Plain text of a proposal, for aria-labels. */
export const textoPropuesta = (p: Propuesta): string => `${p.antes}${p.negrita}${p.despues}`;
