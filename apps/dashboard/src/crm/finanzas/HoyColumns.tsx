/** «Qué hacer hoy»: Sebastián (transfers) and Tatiana (giros, and who owes her). Each headline is the exact sum of the list under it. */
import { useRef, useState, type ReactNode } from "react";
import { intentKey, settleIntent } from "../caseCommands";
import { crmHash, type CrmSection } from "../crmRoute";
import { Button, toast } from "../ui";
import type { HoyData, HoyDeben, HoyGiro, HoyTransfer } from "./financeApi";
import { collectInvoice, payTransfer, undoCollect, undoTransfer, withDeben, withTransfer, withoutDeben, withoutTransfer } from "./hoyCommands";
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

export function SebastianColumn({ data, today, navigate, reload, patch }: { data: HoyData["sebastian"]; today: string; navigate: Navigate; reload: () => void; patch: Patch }) {
  const [open, setOpen] = useState<string | null>(null);
  const sending = useRef(new Set<string>());
  // The row leaves at once; the answer only confirms it (a refusal puts it back, a success reloads in the background).
  async function pay(item: HoyTransfer, day: string) {
    if (sending.current.has(item.id)) return;
    sending.current.add(item.id);
    const intents = item.parts.map((p) => `pay-order|${p.order_id}|${day}`);
    setOpen(null);
    patch((d) => withoutTransfer(d, item.id));
    try {
      const versions = await payTransfer(item, day, (orderId) => intentKey(`pay-order|${orderId}|${day}`));
      settleIntent(intents);
      toast(`${item.supplier}: ${clp(item.amount_clp)} marcado como pagado a mano`, "good", {
        action: { label: "Deshacer", onClick: () => { void undoTransfer(item, versions).then(reload, (e) => toast(refusalText(e), "bad")); } },
      });
    } catch (e) {
      settleIntent(intents, e);
      patch((d) => withTransfer(d, item));
      toast(refusalText(e), "bad");
    } finally {
      sending.current.delete(item.id);
      reload();
    }
  }
  const t = data.transferir;
  const cap = data.capital;
  return (
    <Column initial="S" name="Sebastián" role="Pone la plata de las compras" kicker="Transferir hoy"
      big={t.length ? clp(data.transferir_total) : "Nada pendiente"} dim={t.length === 0}
      note={t.length ? `${plural(t.length, "transferencia", "transferencias")} por pedidos del proveedor sin pagar. Suma de la lista de abajo.` : "Ningún pedido al proveedor está sin pagar."}
      extra={cap.amount > 0 ? (
        <p className="mt-2.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[12.5px] text-ink-muted">
          <span>Capital que sigue fuera:</span><b className="tabular-nums text-ink">≈ {clp(cap.amount)}</b>
          <span className="rounded-full border border-dashed border-warn/60 bg-warn-bg px-2 text-[11.5px] leading-[18px] text-warn">≈ Estimado</span>
        </p>
      ) : null}
      foot={<Later>Después de transferir, vuelve a Sebastián su capital más el 50 % de la ganancia de cada venta, cuando el cliente paga.
        <LinkButton href={crmHash("fin-impuestos")} onClick={() => navigate("fin-impuestos")}>Ver el reparto</LinkButton></Later>}>
      <ol className="pb-1">
        {t.map((item, i) => {
          const chips: ActChip[] = [
            item.overdue_days > 0 ? { tone: "bad", text: `Sin pagar hace ${plural(item.overdue_days, "día", "días")}` } : item.ordered_on === today ? { tone: "warn", text: "Pedido de hoy" } : { tone: "info", text: `Para el ${shortDate(item.ordered_on)}` },
            { tone: "plain", text: item.source === "pedido_pdf" ? "Pedido al proveedor (PDF)" : "Anotado a mano" },
            ...(item.sin_venta ? [{ tone: "miss", text: "Venta sin identificar" } as ActChip] : []),
          ];
          const single = item.parts.length === 1 ? item.parts[0] : null;
          const caseId = item.parts.find((p) => p.case_id)?.case_id;
          return (
            <ActRow key={item.id} rank={i + 1} title={`${item.supplier} · pedido del ${shortDate(item.ordered_on, Number(today.slice(0, 4)))}`}
              why={single ? single.label : `${plural(item.parts.length, "pedido", "pedidos")} el mismo día al mismo proveedor.`}
              parts={item.parts.map((p) => ({ label: p.label, amount: p.amount_clp }))} chips={chips} amount={item.amount_clp}
              link={caseId ? <LinkButton href={crmHash("fin-venta", caseId)} onClick={() => navigate("fin-venta", caseId)}>Ver la venta</LinkButton> : null}
              action={<Button variant="primary" className="!h-10 !px-4 !text-[13px] max-sm:flex-1" onClick={() => setOpen(open === item.id ? null : item.id)} aria-expanded={open === item.id}>Transferir</Button>}
              form={open === item.id ? <PayForm verb="Marcar pagado" busy={false} onConfirm={(d) => void pay(item, d)} onCancel={() => setOpen(null)} /> : null} />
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
        <LinkButton href={crmHash("fin-impuestos")} onClick={() => navigate("fin-impuestos")}>Ver impuestos</LinkButton></Later>}>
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
                link={d.case_id ? <LinkButton href={crmHash("fin-venta", d.case_id)} onClick={() => navigate("fin-venta", d.case_id)}>Ver la venta</LinkButton> : null}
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
                link={<LinkButton href={crmHash("fin-venta", a.case_id)} onClick={() => navigate("fin-venta", a.case_id)}>Ver la venta</LinkButton>}
                action={<span className="inline-flex h-10 items-center rounded-md border border-dashed border-line-strong px-3 text-[13px] font-medium text-ink-muted">Emitir factura</span>} />
            ))}
          </ol>
        </>
      )}
    </Column>
  );
}
