/** «Qué hacer hoy»: the unpaid supplier orders («Registrar pago» opens them in Gastos) and Tatiana (giros, and who owes her). Each headline is the exact sum of the list under it. */
import { useRef, useState, type ReactNode } from "react";
import { intentKey, settleIntent } from "../caseCommands";
import { crmHash, type CrmSection } from "../crmRoute";
import { Button, toast } from "../ui";
import type { HoyData, HoyDeben, HoyGiro, HoyPart, HoyTransfer, Payee } from "./financeApi";
import { collectInvoice, undoCollect, withDeben, withoutDeben } from "./hoyCommands";
import { clp, dueChip, plural, readLabel, shortDate } from "./hoyFormat";
import { ActRow, PayForm, refusalText, type ActChip } from "./HoyPay";

type Navigate = (section: CrmSection, id?: string | null) => void;
type Patch = (change: (d: HoyData) => HoyData) => void;
const SII_URL = "https://www.sii.cl/";
const BIG = "text-[30px] font-bold leading-[1.1] tracking-tight text-ink sm:text-[32px]";

function Column({ initial, name, role, kicker, big, dim, note, extra, children, foot }: {
  initial: string; name: string; role: string; kicker: string; big: string; dim: boolean; note: string; extra?: ReactNode; children: ReactNode; foot?: ReactNode;
}) {
  const id = `hoy-${name.toLowerCase()}`;
  return (
    <article className="min-w-0 rounded-lg border border-line bg-canvas-raised" aria-labelledby={id}>
      <div className="border-b border-line px-[18px] pb-4 pt-[18px]">
        <div className="mb-3 flex items-center gap-2.5">
          <span aria-hidden="true" className="grid h-[30px] w-[30px] place-items-center rounded-full bg-brand-100 text-[13px] font-bold text-accent-strong">{initial}</span>
          <div><b id={id} className="text-[15px] text-ink">{name}</b><span className="block text-[12.5px] leading-tight text-ink-muted">{role}</span></div>
        </div>
        <p className="text-[12.5px] font-medium text-ink-muted">{kicker}</p>
        <p className={`${BIG} mt-0.5 ${dim ? "!text-ink-faint" : ""}`}>{big}</p>
        <p className="mt-1.5 text-[12.5px] text-ink-muted">{note}</p>
        {extra}
      </div>
      {children}
      {foot}
    </article>
  );
}

function Later({ children }: { children: ReactNode }) {
  return <p className="flex flex-wrap items-center gap-x-2 gap-y-1 border-t border-line px-[18px] py-3.5 text-[13px] text-ink-muted">{children}</p>;
}

function LinkButton({ onClick, href, children }: { onClick: () => void; href: string; children: ReactNode }) {
  return (
    <a href={href} onClick={(e) => { if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return; e.preventDefault(); onClick(); }}
      className="inline-flex min-h-8 items-center text-[13px] font-semibold text-accent underline underline-offset-[3px]">{children}</a>
  );
}

/** Supplier orders still unpaid. No assumption about who pays: «Registrar pago» opens the order in Gastos, where the payer is chosen by hand. */
/** A part that already has payments says how much is left: «pagado $X de $Y» (the amount shown is what falta). */
export const partNote = (p: { total_clp?: number; paid_clp?: number }): string => (p.paid_clp && p.total_clp ? ` · pagado ${clp(p.paid_clp)} de ${clp(p.total_clp)}, falta lo que ves` : "");

const money2 = (n: number) => n.toLocaleString("es-CL", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** The message for whoever pays the suppliers: each unpaid order in the currency it is paid in, then the totals. */
/** What is left of some orders in their own currencies (a partly paid one: in the same proportion as the pesos); empty when all in pesos. */
export function owedForeign(parts: HoyPart[]): Array<[string, number]> {
  const own = new Map<string, number>();
  for (const p of parts) {
    if (p.currency === "CLP") continue;
    own.set(p.currency, (own.get(p.currency) ?? 0) + (p.total_clp ? (p.amount_original * p.amount_clp) / p.total_clp : p.amount_original));
  }
  return [...own];
}
export const foreignText = (f: Array<[string, number]>) => f.map(([c, a]) => `${c} ${money2(a)}`).join(" + ");
/** «Proveedor — pedido 9» → «Proveedor»: who is paid, without the order note. */
export const supplierOf = (supplier: string) => supplier.split(" — ")[0];
const oneLine = (s: string) => s.split("\n").map((l) => l.trim()).filter(Boolean).join(" · ");

/** The WhatsApp message for Sebastián; with `options`, also where to send the money (to us, or to each supplier directly) and what comes back. */
export function payText(orders: HoyTransfer[], total: number, options?: { nosotros: Payee | null; vuelve?: { total: number; cobrado: number } }): string {
  const all = new Map<string, number>();
  let pesos = 0;
  const lines = orders.map((o) => {
    const own = owedForeign(o.parts);
    for (const [c, a] of own) all.set(c, (all.get(c) ?? 0) + a);
    pesos += o.parts.reduce((a, p) => a + (p.currency === "CLP" ? p.amount_clp : 0), 0);
    const foreign = foreignText(own);
    return `• ${o.supplier}: ${foreign ? `${foreign} (≈ ${clp(o.amount_clp)})` : clp(o.amount_clp)}`;
  });
  const split = [...[...all].map(([c, a]) => `${c} ${money2(a)}`), ...(pesos ? [`${clp(pesos)} en pesos`] : [])].join(" + ");
  const text = ["Pedidos a proveedores por pagar:", ...lines, `Total: ${split} (≈ ${clp(total)} con IVA; los pesos de moneda extranjera son estimados)`];
  if (!options) return text.join("\n");
  const suppliers = [...new Map(orders.map((o) => [o.supplier_key, o])).values()];
  return [...text, "",
    "Opción 1: nos transfieres y pagamos nosotros.", `  ${options.nosotros ? oneLine(options.nosotros.details) : "faltan nuestros datos"}`, "",
    "Opción 2: pagas directo al proveedor (Wise).", ...suppliers.map((o) => `  ${supplierOf(o.supplier)}: ${o.payee ? oneLine(o.payee.details) : "faltan los datos (se los pedimos)"}`),
    ...(options.vuelve ? ["", `Vuelve de estas ventas: ${clp(options.vuelve.total)} con IVA (ya cobrado ${clp(options.vuelve.cobrado)}).`] : []),
  ].join("\n");
}

export function SebastianColumn({ data, today, navigate }: { data: HoyData["sebastian"]; today: string; navigate: Navigate; reload?: () => void; patch?: Patch }) {
  const t = data.transferir;
  return (
    <Column initial="P" name="Proveedores" role="Pedidos al proveedor sin pagar" kicker="Por pagar"
      big={t.length ? clp(data.transferir_total) : "Nada pendiente"} dim={t.length === 0}
      note={t.length ? `${plural(t.length, "pedido", "pedidos")} sin pagar, con IVA. Quién puso la plata se elige al registrar el pago.` : "Ningún pedido al proveedor está sin pagar."}
      extra={t.length ? (
        <Button className="mt-3" onClick={() => { const ask = t.filter((i) => !i.held_clp); void navigator.clipboard?.writeText(payText(ask, ask.reduce((a, o) => a + o.amount_clp, 0), { nosotros: data.nosotros ?? null })).then(() => toast("Copiado: pégalo en WhatsApp", "good"), () => toast("No se pudo copiar", "bad")); }}>
          Copiar para Sebastián
        </Button>
      ) : undefined}>
      <ol className="pb-1">
        {t.map((item, i) => {
          const chips: ActChip[] = [
            item.overdue_days > 0 ? { tone: "bad", text: `Sin pagar hace ${plural(item.overdue_days, "día", "días")}` } : item.ordered_on === today ? { tone: "warn", text: "Pedido de hoy" } : { tone: "plain", text: `Pedido del ${shortDate(item.ordered_on, Number(today.slice(0, 4)))}` },
            { tone: "plain", text: item.source === "pedido_pdf" ? "Pedido al proveedor (PDF)" : "Anotado a mano" },
            ...(item.sin_venta ? [{ tone: "miss", text: "Venta sin identificar" } as ActChip] : []),
          ];
          const single = item.parts.length === 1 ? item.parts[0] : null;
          const caseId = item.parts.find((p) => p.case_id)?.case_id;
          return (
            <ActRow key={item.id} rank={i + 1} title={`${item.supplier} · pedido del ${shortDate(item.ordered_on, Number(today.slice(0, 4)))}`}
              why={single ? `${single.label}${partNote(single)}` : `${plural(item.parts.length, "pedido", "pedidos")} el mismo día al mismo proveedor.`}
              parts={item.parts.map((p) => ({ label: `${p.label}${partNote(p)}`, amount: p.amount_clp }))} chips={chips} amount={item.amount_clp}
              link={caseId ? <LinkButton href={crmHash("fin-casos", caseId)} onClick={() => navigate("fin-casos", caseId)}>Ver la venta</LinkButton> : null}
              action={<Button variant="primary" className="!h-10 !px-4 !text-[13px] max-sm:flex-1" onClick={() => navigate("fin-gastos", item.parts[0]?.order_id ?? null)}>Registrar pago</Button>} />
          );
        })}
      </ol>
    </Column>
  );
}

function giroRow(g: HoyGiro, i: number, read: string): ReactNode {
  if (g.convenio) {
    return (
      <ActRow key={g.folio ?? g.label} rank={i + 1} title={g.label} why={`En convenio de pago (res. ${g.convenio}) · se paga en cuotas en la TGR`}
        chips={[{ tone: "plain", text: `Folio ${g.folio}` }, { tone: "plain", text: `SII · ${read}` }]} amount={g.amount_clp} action={null} />
    );
  }
  const chips: ActChip[] = [
    g.overdue_days > 0 ? { tone: "bad", text: `Vencido hace ${plural(g.overdue_days, "día", "días")}` } : { tone: "info", text: `Vence el ${shortDate(g.due_on)}` },
    g.estimated ? { tone: "warn", text: "≈ Estimado (sin giro leído)" } : { tone: "plain", text: `SII · ${read}` },
  ];
  return (
    <ActRow key={`${g.folio ?? g.label}`} rank={i + 1} title={g.label} estimated={g.estimated}
      why={g.folio ? `Folio ${g.folio}. ${g.overdue_days > 0 ? `Venció el ${shortDate(g.due_on)}.` : `Vence el ${shortDate(g.due_on)}.`}` : `Se calcula de las ventas y compras del mes; no hay giro leído.`}
      chips={chips} amount={g.amount_clp}
      action={<a href={SII_URL} target="_blank" rel="noopener noreferrer" className="inline-flex h-10 items-center justify-center rounded-md bg-brand-700 px-4 text-[13px] font-medium text-white hover:bg-brand-900 max-sm:flex-1">Pagar giro<span className="sr-only"> (abre el SII en otra pestaña)</span></a>} />
  );
}

export function TatianaColumn({ data, today, sii, navigate, reload, patch }: { data: HoyData["tatiana"]; today: string; sii: HoyData["sources"][number]; navigate: Navigate; reload: () => void; patch: Patch }) {
  const [open, setOpen] = useState<string | null>(null);
  const sending = useRef(new Set<string>());
  const read = readLabel(sii.read_at, today);
  const key = (d: HoyDeben) => d.invoice_id ?? `anticipo-${d.case_id}`;
  async function collect(d: HoyDeben, day: string) {
    const id = key(d);
    if (sending.current.has(id)) return;
    sending.current.add(id);
    const intent = `collect|${id}|${day}`;
    setOpen(null);
    patch((x) => withoutDeben(x, d.invoice_id));
    try {
      const receipt = await collectInvoice(d, day, intentKey(intent));
      settleIntent([intent]);
      toast(`${d.label}: ${clp(d.amount_clp)} marcada como cobrada a mano`, "good", {
        action: { label: "Deshacer", onClick: () => { void undoCollect(d, receipt).then(reload, (e) => toast(refusalText(e), "bad")); } },
      });
    } catch (e) {
      settleIntent([intent], e);
      patch((x) => withDeben(x, d));
      toast(refusalText(e), "bad");
    } finally {
      sending.current.delete(id);
      reload();
    }
  }
  const g = data.giros;
  const due = g.filter((x) => !x.convenio);
  const overdue = due.filter((x) => x.overdue_days > 0).length;
  const estimated = g.some((x) => x.estimated);
  return (
    <Column initial="T" name="Tatiana" role="Factura con su RUT y paga el IVA" kicker="Pagar hoy al SII"
      big={due.length ? clp(data.giros_total) : "Al día con el SII"} dim={due.length === 0}
      extra={data.giros_convenio_total > 0 ? <p className="mt-1 text-[12.5px] text-ink-muted">Incluye {clp(data.giros_convenio_total)} en convenio de pago</p> : null}
      note={due.length
        ? `${estimated ? "Estimado: no se ha leído ningún giro del SII." : `${plural(due.length, "giro", "giros")}${overdue ? `, ${overdue} vencido${overdue === 1 ? "" : "s"}` : ""}, leídos del SII ${read}.`} Pueden sumar reajuste e intereses: confirma el monto en el SII.`
        : `Sin giros pendientes en la última lectura del SII (${read}).`}
      foot={<Later>Más adelante: {plural(data.por_emitir_count, "factura por emitir", "facturas por emitir")}
        {data.next_f29 ? ` y el próximo F29 (${shortDate(data.next_f29.date)}${data.next_f29.estimated ? ", estimado" : ""}).` : "."}
        <LinkButton href={crmHash("fin-iva")} onClick={() => navigate("fin-iva")}>Ver impuestos</LinkButton></Later>}>
      <ol className="pb-1">{g.map((x, i) => giroRow(x, i, read))}</ol>
      <div className="flex items-baseline justify-between gap-2 border-t border-line px-[18px] pb-1.5 pt-3.5 text-xs font-bold uppercase tracking-wider text-ink-muted">
        <span>Y además le deben</span><span className="text-[13px] normal-case tracking-normal text-ink tabular-nums">{clp(data.le_deben_total)}</span>
      </div>
      {data.le_deben.length === 0 ? <p className="px-[18px] pb-3 text-[13px] text-ink-muted">Nadie le debe una factura abierta.</p> : (
        <ol className="pb-1">
          {data.le_deben.map((d, i) => {
            const due = dueChip(d.overdue_days, d.due_on, today, "Vencida");
            const chips: ActChip[] = d.falta_factura
              ? [{ tone: d.overdue_days > 0 ? "warn" : "info", text: d.overdue_days > 0 ? `Atrasado ${plural(d.overdue_days, "día", "días")}` : `Esperado el ${shortDate(d.due_on)}` },
                 { tone: "plain", text: "OC del cliente" }, { tone: "miss", text: "Falta emitir factura" }]
              : [{ tone: due.tone, text: due.text }, { tone: "plain", text: `SII · ${read}` }];
            return (
              <ActRow key={key(d)} rank={i + 1} title={d.label}
                why={(d.falta_factura ? "Anticipo del 50 %: todavía no existe la factura." : `${d.overdue_days > 0 ? "Venció" : "Pago esperado"} el ${shortDate(d.due_on)}. Se debe completa.`)
                  + (d.apartar_iva ? ` Cuando pague, aparta ≈ ${clp(d.apartar_iva)} para el IVA.` : "")}
                chips={chips} amount={d.amount_clp}
                link={d.case_id ? <LinkButton href={crmHash("fin-casos", d.case_id)} onClick={() => navigate("fin-casos", d.case_id)}>Ver la venta</LinkButton> : null}
                action={d.falta_factura
                  ? <span className="inline-flex h-10 items-center rounded-md border border-dashed border-line-strong px-3 text-[13px] font-medium text-ink-muted">Emitir factura</span>
                  : <Button variant="primary" className="!h-10 !px-4 !text-[13px] max-sm:flex-1" onClick={() => setOpen(open === key(d) ? null : key(d))} aria-expanded={open === key(d)}>Cobrar</Button>}
                form={open === key(d) ? <PayForm verb="Marcar cobrada" busy={false} onConfirm={(day) => void collect(d, day)} onCancel={() => setOpen(null)} /> : null} />
            );
          })}
        </ol>
      )}
      {(data.anticipos_recibidos ?? []).length > 0 && (
        <>
          <div className="border-t border-line px-[18px] pb-1.5 pt-3.5 text-xs font-bold uppercase tracking-wider text-ink-muted">Anticipo recibido, falta emitir la factura</div>
          <ol className="pb-1" data-testid="anticipos-recibidos">
            {(data.anticipos_recibidos ?? []).map((a, i) => (
              <ActRow key={a.case_id} rank={i + 1} title={a.label}
                why={`El cliente pagó el anticipo el ${shortDate(a.received_on)}. Falta la factura; no se suma a lo que le deben.`}
                chips={[{ tone: "good", text: "Anticipo recibido" }, { tone: "miss", text: "Falta emitir factura" }]} amount={a.amount_clp}
                link={<LinkButton href={crmHash("fin-casos", a.case_id)} onClick={() => navigate("fin-casos", a.case_id)}>Ver la venta</LinkButton>}
                action={<span className="inline-flex h-10 items-center rounded-md border border-dashed border-line-strong px-3 text-[13px] font-medium text-ink-muted">Emitir factura</span>} />
            ))}
          </ol>
        </>
      )}
    </Column>
  );
}
