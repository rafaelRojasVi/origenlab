/**
 * Pure rules of the «Resumen» tab: what the partner lines list, the alerts of «Ojo esta semana», the
 * inbox «Por registrar» (derived from the snapshot on every render, never stored), and the one mutation
 * the inbox makes (confirm transfers). No React, no clock: «today» is `S.meta.fecha_datos`.
 */
import { daysBetween } from "../../nueva/impuestosCalc";
import { moneyText } from "../kit/Monto";
import type { DineroConfirmable, Iso, MovimientoSocio, PanelSnapshot, PanelTab, RegistrarPreset, Socio, Venta } from "../snapshot/types";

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
  return S.ventas.filter((v) => v.por_socio[socio][campo] > 0).sort((a, b) => b.por_socio[socio][campo] - a.por_socio[socio][campo]);
}

/** Partner transfers of one kind that count in the figures, newest first. */
export const traspasosDe = (S: PanelSnapshot, tipo: MovimientoSocio["tipo"]): MovimientoSocio[] =>
  S.movimientos.socios.filter((x) => x.tipo === tipo && x.cuenta_en_las_cifras).sort((a, b) => (a.fecha < b.fecha ? 1 : -1));

/** Rule: the OTHER partner confirms. Sebastián's entrega → Tatiana; an adelanto or a devolución → Sebastián (he receives it, or he is the other one). */
export const quienConfirma = (x: Pick<MovimientoSocio, "tipo">): "Tatiana" | "Sebastián" => (x.tipo === "entrega" ? "Tatiana" : "Sebastián");

const TIPO_TEXTO: Record<string, string> = { entrega: "entrega", te_volvio: "devolución", retiro: "adelanto", aporte: "aporte" };
export const textoTraspaso = (x: Pick<MovimientoSocio, "tipo">): string => TIPO_TEXTO[x.tipo] ?? x.tipo;

export const porConfirmar = (S: PanelSnapshot): MovimientoSocio[] => S.movimientos.socios.filter((x) => x.estado === "por_confirmar");

/* ───────────── the one mutation: confirm transfers (pure; `apply` keeps the undo) ───────────── */

const sube = (d: DineroConfirmable, monto: number): DineroConfirmable => ({ ...d, confirmado: d.confirmado + monto, por_confirmar: d.por_confirmar - monto });

export function confirmarTraspasos(S: PanelSnapshot, ids: readonly string[]): PanelSnapshot {
  const xs = S.movimientos.socios.filter((x) => ids.includes(x.id) && x.estado === "por_confirmar");
  if (!xs.length) return S;
  const sum = (tipo: MovimientoSocio["tipo"]) => xs.filter((x) => x.tipo === tipo).reduce((s, x) => s + x.monto, 0);
  const { tatiana, sebastian } = S.socios;
  return {
    ...S,
    socios: {
      ...S.socios,
      tatiana: { ...tatiana, adelanto_tomado: sube(tatiana.adelanto_tomado, sum("retiro")) },
      sebastian: { ...sebastian, capital_puesto: sube(sebastian.capital_puesto, sum("entrega")), devuelto: sube(sebastian.devuelto, sum("te_volvio")) },
    },
    movimientos: {
      ...S.movimientos,
      socios: S.movimientos.socios.map((x) => (xs.includes(x) ? { ...x, confirmado: true, estado: "confirmada" as const, confirmado_el: S.meta.fecha_datos } : x)),
      resumen: { ...S.movimientos.resumen, n_confirmados: S.movimientos.resumen.n_confirmados + xs.length, n_por_confirmar: S.movimientos.resumen.n_por_confirmar - xs.length },
    },
  };
}

/* ───────────── «Ojo esta semana»: at most four alerts ───────────── */

export type AlertaDestino = PanelTab | "calendario";
export interface Alerta {
  id: string;
  texto: string;
  sub?: string;
  monto?: string;
  destino: AlertaDestino;
  enlace: string;
}

const MAX_ALERTAS = 4;

export function alertas(S: PanelSnapshot): Alerta[] {
  const C = S.calendario;
  const hoy = C.hoy;
  const A: Alerta[] = [];
  if (C.primer_deficit) {
    const d = C.primer_deficit;
    A.push({ id: "deficit", texto: `La caja de la empresa baja de cero el ${dia(d.fecha)} (${relativo(d.fecha, hoy)})`, monto: `${moneyText(d.monto, { estimado: true })} con IVA`, destino: "calendario", enlace: "Ver el calendario" });
  }
  const cuota = C.eventos.filter((e) => e.tipo === "cuota_convenio_tgr" && e.fecha && e.fecha >= hoy).sort((a, b) => ((a.fecha ?? "") < (b.fecha ?? "") ? -1 : 1))[0];
  if (cuota?.fecha) {
    A.push({ id: "cuota", texto: `Cuotas de Tesorería el ${dia(cuota.fecha)} (${relativo(cuota.fecha, hoy)})`, sub: [cuota.detalle, cuota.fuente && `Fuente: ${cuota.fuente}.`].filter(Boolean).join(". "), monto: `${moneyText(cuota.monto)} sin IVA`, destino: "impuestos", enlace: "Ver Impuestos" });
  }
  const g = S.impuestos.giro_sin_convenio;
  if (g) A.push({ id: "giro", texto: `Giro de Tesorería vencido el ${dia(g.vencido_desde)}, sin convenio`, sub: `Giro ${g.folio}. Fuente: ${g.fuente}.`, monto: `${moneyText(g.total_tgr)} con recargos`, destino: "impuestos", enlace: "Ver Impuestos" });
  const ap = C.aporte_sebastian;
  if (ap && ap.total > 0) {
    const meses = [...new Set(ap.items.filter((x) => x.fecha).map((x) => mes(x.fecha as Iso)))];
    const cuando = !meses.length ? "en las próximas semanas" : meses.length === 1 ? `en ${meses[0]}` : `entre ${meses[0]} y ${meses[meses.length - 1]}`;
    const con = ap.total_con_fecha;
    const sin = ap.total - con;
    const texto = con > 0
      ? `Sebastián tiene que poner ${moneyText(con, { estimado: true })} ${cuando} para las importaciones${sin > 0 ? ` + ${moneyText(sin, { estimado: true })} sin día todavía` : ""}`
      : `Sebastián tiene que poner ${moneyText(ap.total, { estimado: true })} para las importaciones, sin día todavía`;
    const iva = ap.items.some((x) => /iva/i.test(x.texto));
    A.push({ id: "aporte", texto, sub: [iva ? "Incluye el IVA de importación, que vuelve después." : "Neto.", ap.nota].filter(Boolean).join(" "), destino: "ventas", enlace: "Ver Ventas" });
  }
  const fv = C.atrasados.filter((e) => e.tipo === "factoring_vence");
  if (fv.length) {
    const folios = fv.map((e) => /factura (\d+)/.exec(e.texto)?.[1] ?? "?").join(", ");
    A.push({ id: "factoring", texto: `${fv.length} ${fv.length === 1 ? "factura financiada ya venció" : "facturas financiadas ya vencieron"}`, sub: `Financiamiento de factura (factoring), ${fv.length === 1 ? "factura" : "facturas"} ${folios}: no sabemos si el cliente pagó a la financiera.`, monto: `${moneyText(fv.reduce((s, e) => s + (e.monto ?? 0), 0))} con IVA`, destino: "papeles", enlace: "Ver Papeles" });
  }
  return A.slice(0, MAX_ALERTAS);
}

/* ───────────── «Por registrar»: proposals derived from the snapshot ───────────── */

export type Accion =
  | { tipo: "confirmar"; mv: MovimientoSocio }
  | { tipo: "anotar"; preset: RegistrarPreset }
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

/** A registration of this kind already sits in the cash ledger (the registrar marks new rows `nuevo` + `kind`): its proposal leaves. */
const registrado = (S: PanelSnapshot, kind: string): boolean => S.movimientos.caja.some((c) => c.nuevo === true && c.kind === kind);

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
    if (p.tipo === "impuesto" && registrado(S, "impuesto")) continue;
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
  const sin = S.movimientos.socios.filter((x) => x.estado !== "quitada" && !x.comprobante).length;
  if (sin) L.push({ id: "comp", rank: 3, monto: 0, etiqueta: "Papel", tono: "neutral", antes: "Faltan los comprobantes de ", negrita: `${sin} ${sin === 1 ? "traspaso" : "traspasos"}`, despues: ".", sub: "", tip: "Con comprobante pasan de «por confirmar» a «real».", accion: { tipo: "ir", tab: "movimientos", texto: "Ver en Movimientos" } });
  return L.filter((p) => !ocultas.has(p.id)).sort((a, b) => a.rank - b.rank || b.monto - a.monto);
}

/** Plain text of a proposal, for aria-labels. */
export const textoPropuesta = (p: Propuesta): string => `${p.antes}${p.negrita}${p.despues}`;
