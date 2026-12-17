/** «Ventas»: plain text and groupings for the pipeline, the list filter and the money rows of the sale detail. No money formula here: it only regroups what `finance/venta.py` computed. */
import type { OcCase, StepState, VentaFicha, VentaStep } from "./financeApi";
import { shortDate } from "./hoyFormat";

/** Every state has a glyph AND a word, so colour is never the only signal. */
export const STATE_VIEW: Record<StepState, { glyph: string; word: string }> = {
  hecho: { glyph: "✓", word: "Hecho" },
  parcial: { glyph: "◐", word: "Parcial" },
  siguiente: { glyph: "●", word: "Siguiente paso" },
  pendiente: { glyph: "○", word: "Pendiente" },
};

/** The word of a step: «Sin dato» when there is nothing to read it from, else the state's word. */
export const stateWord = (s: VentaStep): string => (s.sin_dato ? "Sin dato" : STATE_VIEW[s.state].word);

/** The short names that fit under a dot at desktop width. */
export const SHORT_LABEL: Record<string, string> = {
  oc: "OC", pedido: "Pedido", pagado: "Pagado", llego: "Llegó", facturado: "Facturado", cobrado: "Cobrado", repartido: "Repartido",
};

/** «2 dic · 2 pedidos», or just the date, or just the note, or «». */
export function stepLine(s: VentaStep): string {
  return [s.date ? shortDate(s.date) : null, s.note].filter(Boolean).join(" · ");
}

/** «3 de 7 hechos · Siguiente: Pagado por Sebastián»: the one line the phone card shows instead of seven labels. */
export function pipelineSummary(steps: VentaStep[]): string {
  const done = steps.filter((s) => s.state === "hecho").length;
  const next = steps.find((s) => s.state === "siguiente") ?? steps.find((s) => s.state === "parcial");
  return `${done} de ${steps.length} hechos${next ? ` · ${next.state === "parcial" ? "Parcial" : "Siguiente"}: ${next.label}` : ""}`;
}

export type VentasFilter = "curso" | "terminadas";

export const filterSales = (items: OcCase[], f: VentasFilter): OcCase[] => items.filter((c) => c.terminada === (f === "terminadas"));

/** The one-line headline of a sale: the client first, or the title when there is no institution. */
export const saleName = (c: Pick<OcCase, "title" | "org_name">): string => c.org_name ?? c.title;

export type Source = { tone: "neutral" | "info" | "good" | "warn" | "bad"; text: string };
export const SRC = {
  oc: { tone: "info", text: "OC del cliente (PDF)" },
  pedido: { tone: "info", text: "Pedido al proveedor (PDF)" },
  sii: { tone: "good", text: "SII" },
  mano: { tone: "neutral", text: "Anotado a mano" },
  cot: { tone: "info", text: "Cotización" },
  est: { tone: "warn", text: "≈ Estimado" },
  falta: { tone: "bad", text: "Falta" },
} satisfies Record<string, Source>;

const FREIGHT = new Set(["flete", "din", "est_import"]);

/** The ficha's cost lines split in two for display: the goods, and freight + customs. Their sum is the ficha's `cost.neto`. */
export function costSplit(f: VentaFicha): { goods: number; freight: number; hasFreight: boolean } {
  let goods = 0;
  let freight = 0;
  let hasFreight = false;
  for (const l of f.cost.lines) {
    if (l.kind === "factoring") continue; // its own line: a discount, not goods or freight
    if (l.kind && FREIGHT.has(l.kind)) { freight += l.neto; hasFreight = true; } else goods += l.neto;
  }
  return { goods, freight, hasFreight };
}

/** Where the amount of the sale comes from: the SII once it is invoiced in full, else the client's OC PDF, else typed by hand. */
export function saleSource(c: OcCase): Source {
  if (c.steps.find((s) => s.key === "facturado")?.state === "hecho") return SRC.sii;
  if (c.purchase_orders.length > 0) return SRC.oc;
  return c.won_amount?.oc_net != null ? SRC.mano : SRC.cot;  // no OC and no amount typed from one: the quote's total
}

/** Where the cost comes from, as one or two chips. */
export function costSources(f: VentaFicha, c: OcCase): Source[] {
  if (f.cost.kind === "sin_costo") return [SRC.falta];
  if (f.cost.kind === "estimado") return [SRC.est];
  const out: Source[] = [];
  if (f.cost.lines.some((l) => l.kind === "pedido")) out.push(c.supplier_orders.length > 0 ? SRC.pedido : SRC.mano);
  if (f.cost.lines.some((l) => l.kind && l.kind !== "pedido")) out.push(SRC.sii);
  return out;
}

/** The profit is final only when the cost is real and the client has paid it all; before that it is an estimate. */
export const profitIsFinal = (f: VentaFicha, c: OcCase): boolean => f.cost.kind === "real" && c.terminada && !freightMissing(f);

/** An import whose freight and customs are in neither the quote nor a document: the profit leaves them out. */
export const freightMissing = (f: VentaFicha): boolean => f.warnings.some((w) => w.startsWith("falta el flete y la aduana"));
