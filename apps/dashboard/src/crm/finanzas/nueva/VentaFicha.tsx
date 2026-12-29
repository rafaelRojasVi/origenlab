/**
 * «Venta» (detail) — one won sale: what is missing to move it forward, the money of this sale with the source of every figure,
 * how the profit is shared, the 7-step path and its documents. The money is `finance/venta.py` (the ficha); the steps, the next
 * thing and the documents come with the sale from `finance/ocs.py`. Nothing is computed here.
 */
import { useRef, useState, type ReactNode } from "react";
import type { CrmSection } from "../../crmRoute";
import { keyAfterFailure, newCaseCommandKey, useMayRunCaseCommands } from "../../caseCommands";
import { Badge, Button, Drawer, EmptyState, ResourceGate, fmtDate, toast } from "../../ui";
import { faltasOf } from "./ventaFalta";
import { DocViewer } from "./DocViewer";
import { fetchCaseDocumentUrl } from "../../caseDocuments";
import { fetchVentaInvoices, type VentaInvoice } from "./facturasApi";
import { fetchGastos, type GastoRow } from "./gastosApi";
import { documentUrl } from "./docsApi";
import type { FinDocument } from "./plataApi";
import { useResource } from "../../useResource";
import { fetchFinanceOcs, fetchFinanceVenta, financeRefusal, setCaseDistributed, type OcCase, type VentaFicha } from "../financeApi";
import { PayForm } from "../HoyPay";
import { clp } from "../hoyFormat";
import { PipelineVertical } from "../VentaPipeline";
import { AttachButton } from "../VentaDocs";
import { AdvanceReceived } from "../AdvanceReceived";
import { WonAmount } from "../WonAmount";
import { ivaLine, reservaNote } from "../ventaFicha";
import { SRC, costSources, costSplit, freightMissing, profitIsFinal, saleName, saleSource, type Source } from "../ventasView";

type Navigate = (section: CrmSection, id?: string | null) => void;

const Panel = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="rounded-lg border border-line bg-canvas-raised" aria-label={title}>
    <h3 className="px-[18px] pb-2 pt-4 text-[15px] font-bold text-ink">{title}</h3>
    <div className="px-[18px] pb-[18px]">{children}</div>
  </section>
);

const Chips = ({ sources }: { sources: Source[] }) => (
  <span className="mt-1 flex flex-wrap gap-1.5">{sources.map((s) => <Badge key={s.text} tone={s.tone}>{s.text}</Badge>)}</span>
);

function MoneyRow({ label, note, value, sources, total, dashed }: { label: string; note?: ReactNode; value: ReactNode; sources?: Source[]; total?: boolean; dashed?: boolean }) {
  return (
    <div className={`flex items-start justify-between gap-3 py-2.5 text-[13px] ${total ? "border-t-2 border-ink text-sm font-bold" : "border-t border-line first:border-t-0"}`}>
      <dt className="min-w-0">
        {label}
        {note ? <span className="block text-xs font-normal text-ink-muted">{note}</span> : null}
        {sources ? <Chips sources={sources} /> : null}
      </dt>
      <dd className={`flex-none whitespace-nowrap font-semibold tabular-nums ${dashed ? "border-b border-dashed border-warn italic" : ""}`}>{value}</dd>
    </div>
  );
}

/** «Venta sin IVA», with «Monto según la OC» (won_net_override): «Cotizado · OC» when they differ, and its edit. */
function VentaSinIvaRow({ f, c, reload }: { f: VentaFicha; c: OcCase; reload: () => void }) {
  return <MoneyRow label="Venta sin IVA" note={<WonAmount f={f} onDone={reload} />} value={f.sale ? clp(f.sale.neto) : "-"} sources={[saleSource(c)]} />;
}

type PatchFicha = (change: (f: VentaFicha) => VentaFicha) => void;

function LaPlata({ f, c, reload, patch }: { f: VentaFicha; c: OcCase; reload: () => void; patch: PatchFicha }) {
  const split = costSplit(f);
  const final = profitIsFinal(f, c);
  const factoringNeto = f.cost.lines.filter((l) => l.kind === "factoring").reduce((a, l) => a + l.neto, 0);
  const estImport = f.cost.lines.some((l) => l.kind === "est_import");
  const freightSources: Source[] = f.cost.lines.some((l) => l.kind === "est_import") ? [SRC.est] : split.hasFreight ? [SRC.sii] : [];
  return (
    <Panel title="La plata de esta venta">
      <dl>
        <MoneyRow label="Venta con IVA" note={c.steps.find((s) => s.key === "facturado")?.state === "hecho" ? "Factura emitida" : c.purchase_orders.length > 0 || f.won_amount.oc_net != null ? "Total de la OC" : "Total cotizado"} value={f.sale ? clp(f.sale.total) : "-"} sources={[saleSource(c)]} />
        <VentaSinIvaRow f={f} c={c} reload={reload} />
        {f.cost.kind === "mixto" ? <p className="mb-1 text-[12px] font-semibold text-warn">Costo mixto: pedido real, importación estimada.</p> : null}
        <MoneyRow label="Costo del proveedor" value={f.cost.kind === "sin_costo" ? "Sin pedido" : `− ${clp(split.goods)}`} sources={costSources(f, c)} dashed={f.cost.kind === "estimado"} />
        <MoneyRow label={estImport ? "Fletes y aduana (estimado)" : "Fletes y aduana"} value={split.hasFreight ? `− ${clp(split.freight)}` : "Sin dato"} sources={freightSources} dashed={estImport && split.hasFreight} />
        {factoringNeto > 0 ? <MoneyRow label="Factoring (descuento)" note="Diferencia de precio de la cesión: un costo de esta venta, no plata que puso Sebastián. Sin IVA." value={`− ${clp(factoringNeto)}`} sources={[SRC.sii]} /> : null}
        <MoneyRow label="Reserva de renta" note={reservaNote(f)} value={`− ${clp(f.renta.reserva)}`} sources={[SRC.mano]} />
        <MoneyRow total label={`Ganancia ${final ? "final" : "estimada"}`} note={f.ganancia_real === null ? "No se puede calcular: falta el costo del proveedor." : freightMissing(f) ? "Sin flete ni aduana: la real será menor." : undefined}
          value={f.ganancia_real === null ? "-" : `${final ? "" : "≈ "}${clp(f.ganancia_real)}`} sources={f.ganancia_real === null ? undefined : [final ? { tone: "good", text: "Final" } : SRC.est]} />
      </dl>
      <p className="mt-3 text-[13px]" data-testid="venta-iva">{ivaLine(f, clp)}</p>
      <p className="mt-1 text-xs text-ink-faint">El IVA no es ganancia. Cobrado {clp(f.cobrado)}{f.por_cobrar !== null ? ` · por cobrar ${clp(Math.max(f.por_cobrar, 0))}` : ""}.</p>
      <AdvanceReceived f={f} onDone={reload} patch={patch} />
      {f.cost.lines.length > 0 ? (
        <details className="mt-3 text-[13px]">
          <summary className="cursor-pointer font-semibold text-accent">Detalle del costo</summary>
          <ul className="mt-2 flex flex-col gap-1">
            {f.cost.lines.map((l, i) => (
              <li key={`${l.supplier}-${i}`} className="flex flex-wrap justify-between gap-x-3">
                <span className="min-w-0 break-words">{l.source ?? l.supplier}{l.kind === "est_import" || l.kind === "est_producto" ? <span className="ml-1.5 rounded-full border border-dashed border-warn/50 px-1.5 text-[11px] text-warn">estimado</span> : null}{l.paid_on ? ` · pagado ${fmtDate(l.paid_on)}` : ""}{l.received_on ? ` · llegó ${fmtDate(l.received_on)}` : ""}</span>
                <span className="tabular-nums">{clp(l.total)}</span>
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </Panel>
  );
}

const REFUSED: Record<string, string> = {
  sale_not_collected: "El cliente todavía no paga toda la venta.",
  sale_without_cost: "Falta registrar el costo real de la venta.",
  distributed_on_in_future: "La fecha no puede ser futura.",
  case_version_conflict: "Alguien cambió esta venta recién; se recargó. Vuelve a intentarlo.",
};

/** «Marcar repartida»: the day the profit was shared out, by hand. Only a sale collected in full with a real cost; it can be undone. */
function Repartida({ f, final, reload, patch }: { f: VentaFicha; final: boolean; reload: () => void; patch: PatchFicha }) {
  const may = useMayRunCaseCommands();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const key = useRef(newCaseCommandKey());
  const version = f.won_amount?.case_version ?? null;
  async function send(day: string | null) {
    if (version === null || busy) return;
    setBusy(true);
    setOpen(false);
    // Shown at once; the command moves the case to the next version. A refusal puts the ficha back.
    patch((x) => ({ ...x, distributed_on: day, distributed: day ? x.distributed : null, won_amount: { ...x.won_amount, case_version: version + 1 } }));
    try {
      await setCaseDistributed({ opportunity_id: f.case_id, opportunity_version: version, distributed_on: day }, key.current);
      key.current = newCaseCommandKey();
      toast(day ? "Venta marcada como repartida." : "La venta vuelve a estar sin repartir.", "good");
    } catch (err) {
      patch(() => f);
      key.current = keyAfterFailure(err, key.current);
      toast(REFUSED[financeRefusal(err)?.code ?? ""] ?? "No se pudo guardar. Revisa la conexión y vuelve a intentar.", "bad");
    } finally {
      setBusy(false);
      reload();
    }
  }
  if (f.distributed_on) {
    const d = f.distributed;
    const took = d && d.sebastian != null && d.tatiana != null ? d : null;
    const changed = took !== null && f.sebastian !== null && f.tatiana !== null && (took.sebastian !== f.sebastian.total || took.tatiana !== f.tatiana.mitad);
    return (
      <div className="mt-3 border-t border-line pt-3" data-testid="repartida">
        <div className="flex flex-wrap items-center gap-3">
          <p className="text-sm"><Badge tone="good">Repartida</Badge> <span className="ml-1">el {fmtDate(f.distributed_on)}. Marcado a mano: el banco no está conectado.</span></p>
          {may && version !== null ? <Button variant="quiet" disabled={busy} onClick={() => void send(null)}>Deshacer</Button> : null}
        </div>
        {took ? <p className="mt-1 text-[13px] tabular-nums">Sebastián recibió {clp(took.sebastian!)} · Tatiana {clp(took.tatiana!)}</p> : null}
        {changed ? <p className="mt-1 text-[12.5px] text-warn">El costo de la venta cambió después del reparto: las cifras de arriba ya no son las que se repartieron.</p> : null}
      </div>
    );
  }
  if (!final || !may || version === null) return null;
  return (
    <div className="mt-3 border-t border-line pt-3">
      {open ? <PayForm verb="Marcar repartida" label="Fecha del reparto" busy={busy} onConfirm={(day) => void send(day)} onCancel={() => setOpen(false)} />
        : <Button variant="primary" onClick={() => setOpen(true)}>Marcar repartida</Button>}
    </div>
  );
}

function Reparto({ f, c, reload, patch }: { f: VentaFicha; c: OcCase; reload: () => void; patch: PatchFicha }) {
  const final = profitIsFinal(f, c);
  const why = freightMissing(f) ? "falta el flete y la aduana" : f.cost.kind === "mixto" ? "falta el costo real de importación" : f.cost.kind !== "real" ? "el costo todavía es una estimación" : !c.terminada ? "el cliente aún no paga todo" : "";
  return (
    <Panel title="Reparto de la ganancia">
      {!f.sebastian || !f.tatiana ? <p className="text-[13px] text-ink-muted">El reparto se calcula cuando estén el pedido y los gastos.</p> : (
        <>
          <div className="grid gap-3 min-[520px]:grid-cols-2">
            <div className="rounded-lg border border-line bg-canvas-sunken px-3.5 py-3">
              <p className="text-xs font-semibold text-ink-muted">Sebastián recibe</p>
              <p className="my-0.5 text-xl font-bold tracking-tight tabular-nums">{final ? "" : "≈ "}{clp(f.sebastian.total)}</p>
              <p className="text-[12.5px] text-ink-muted">Su capital {clp(f.sebastian.capital)}{f.sebastian.capital_puesto < f.sebastian.capital ? ` (ya puesto ${clp(f.sebastian.capital_puesto)})` : ""} + {Math.round(f.split_pct * 100)} % de la ganancia {clp(f.sebastian.mitad)}</p>
            </div>
            <div className="rounded-lg border border-line bg-canvas-sunken px-3.5 py-3">
              <p className="text-xs font-semibold text-ink-muted">Tatiana recibe</p>
              <p className="my-0.5 text-xl font-bold tracking-tight tabular-nums">{final ? "" : "≈ "}{clp(f.tatiana.mitad)}</p>
              <p className="text-[12.5px] text-ink-muted">{100 - Math.round(f.split_pct * 100)} % de la ganancia</p>
            </div>
          </div>
          <p className="mt-2.5 text-[12.5px] text-ink-muted">
            {final ? "Cifras finales: el cliente pagó la venta completa." : `Estimado: ${why}. Se reparte cuando el cliente pague.`}
          </p>
          <Repartida f={f} final={final} reload={reload} patch={patch} />
        </>
      )}
    </Panel>
  );
}

/** «Papeles»: every paper of the sale in one list, each opening in the viewer; what is missing is named. */
export function Papeles({ c, onChanged }: { c: OcCase; onChanged: () => void }) {
  const [inv] = useResource(fetchVentaInvoices);
  const [gas] = useResource(fetchGastos);
  const [open, setOpen] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const caseDoc = (d: { document_id: string; original_filename: string; attached_at: string }, kind: string): FinDocument => ({ id: d.document_id, kind, filename: d.original_filename, content_type: /\.pdf$/i.test(d.original_filename) ? "application/pdf" : "image/jpeg", byte_size: 0, attached_at: d.attached_at, attached_by: "" });
  const mine = <T extends { case: { id: string } | null; documents: FinDocument[] }>(rows: T[] | undefined) => (rows ?? []).filter((r) => r.case?.id === c.opportunity_id).flatMap((r) => r.documents).filter((d, i, all) => all.findIndex((x) => x.id === d.id) === i);
  // Registered without its file: the invoice or the order exists, only the paper is missing (never «Falta la factura»).
  const invRows: VentaInvoice[] | undefined = inv.kind === "ready" ? inv.data.rows : undefined;
  const noPdf = (invRows ?? []).filter((r) => r.case?.id === c.opportunity_id && r.documents.length === 0 && !r.anulada_por && r.doc_type !== 61).map((r) => r.folio);
  const invGap = noPdf.length === 0 ? undefined : noPdf.length === 1 ? `Factura ${noPdf[0]} registrada, falta su PDF` : `Facturas ${noPdf.join(", ")} registradas, falta su PDF`;
  // A supplier order's own OC and proforma (attached to the order, not the case) are the order's papers; its invoices and receipts stay purchases.
  const gasRows: GastoRow[] | undefined = gas.kind === "ready" ? gas.data.rows : undefined;
  const gasDocs = mine(gasRows);
  const orderDocIds = new Set((gasRows ?? []).filter((r) => r.case?.id === c.opportunity_id && r.refs?.supplier_order_id)
    .flatMap((r) => r.documents).filter((d) => d.kind === "oc" || d.kind === "otro").map((d) => d.id));
  const orderDocs = [...c.supplier_orders.map((d) => caseDoc(d, "oc")), ...gasDocs.filter((d) => orderDocIds.has(d.id))];
  const orderGap = orderDocs.length === 0 && ["hecho", "parcial"].includes(c.steps?.find((s) => s.key === "pedido")?.state ?? "") ? "Pedido registrado, falta su archivo" : undefined;
  const groups: Array<{ title: string; docs: FinDocument[]; missing: string; gap?: string; fin: boolean }> = [
    { title: "OC del cliente", docs: c.purchase_orders.map((d) => caseDoc(d, "oc")), missing: "Falta la OC del cliente", fin: false },
    { title: "Pedido al proveedor", docs: orderDocs, missing: "Falta el pedido al proveedor", gap: orderGap, fin: false },
    { title: "Facturas de venta", docs: mine(inv.kind === "ready" ? inv.data.rows : undefined), missing: inv.kind === "ready" ? "Falta la factura de venta" : "Cargando…", gap: invGap, fin: true },
    { title: "Facturas de compra y comprobantes", docs: gasDocs.filter((d) => !orderDocIds.has(d.id)), missing: gas.kind === "ready" ? "Ningún gasto de esta venta tiene papel" : "Cargando…", fin: true },
  ];
  const all = groups.flatMap((g) => g.docs);
  const caseIds = new Set([...c.purchase_orders, ...c.supplier_orders].map((d) => d.document_id));
  return (
    <div className="grid gap-4" data-testid="papeles">
      {groups.map((g) => (
        <div key={g.title}>
          <h4 className="mb-1.5 text-[12.5px] font-semibold text-ink-muted">{g.title}</h4>
          {g.docs.length === 0 && !g.gap ? <p><Badge tone="bad">{g.missing}</Badge></p> : null}
          {g.docs.length > 0 ? (
            <ul className="flex flex-col gap-1.5">{g.docs.map((d) => (
              <li key={d.id}><button type="button" onClick={() => setOpen(d.id)} className="text-left text-[13px] text-accent underline underline-offset-2">{d.filename}</button> <span className="text-xs text-ink-muted">{fmtDate(d.attached_at)}</span></li>
            ))}</ul>
          ) : null}
          {g.gap ? <p className={g.docs.length > 0 ? "mt-1.5" : undefined}><Badge tone="warn">{g.gap}</Badge></p> : null}
        </div>
      ))}
      <div className="flex flex-wrap gap-2">
        {c.purchase_orders.length === 0 ? <AttachButton c={c} kind="purchase_order" label="Adjuntar OC del cliente" ariaLabel={`Archivo de la OC del cliente de ${c.title}`} onChanged={onChanged} onError={setErr} /> : null}
        {c.supplier_orders.length === 0 ? <AttachButton c={c} kind="supplier_order" label="Adjuntar pedido a proveedor" ariaLabel={`Archivo del pedido a proveedor de ${c.title}`} onChanged={onChanged} onError={setErr} /> : null}
      </div>
      {err ? <p role="alert" className="text-xs text-bad">{err}</p> : null}
      {open ? <DocViewer title={saleName(c)} docs={all} docId={open} onSelect={setOpen} onClose={() => setOpen(null)} getUrl={(id) => caseIds.has(id) ? fetchCaseDocumentUrl(c.opportunity_id, id) : documentUrl(id, { kind: all.find((d) => d.id === id)?.subject_kind ?? "", id: all.find((d) => d.id === id)?.subject_id ?? "" }).then((r) => r.url)} /> : null}
    </div>
  );
}

function Falta({ c, onChanged, navigate }: { c: OcCase; onChanged: () => void; navigate: Navigate }) {
  const [error, setError] = useState<string | null>(null);
  const f = c.falta;
  if (!f) return null;
  const aria = `${f.action === "attach_oc" ? "Archivo de la OC del cliente" : "Archivo del pedido a proveedor"} de ${c.title} (desde «Qué falta»)`;
  return (
    <Panel title="Qué falta para avanzar">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="min-w-0 flex-1 basis-60 text-sm font-medium">{f.text}</p>
        {f.action === "attach_oc" || f.action === "attach_supplier_order" ? (
          <AttachButton c={c} kind={f.action === "attach_oc" ? "purchase_order" : "supplier_order"} label={f.action === "attach_oc" ? "Adjuntar OC del cliente" : "Adjuntar pedido a proveedor"}
            ariaLabel={aria} onChanged={onChanged} onError={setError} variant="primary" />
        ) : f.action === "go_hoy" ? (
          <button type="button" onClick={() => navigate("fin-facturas")} className="inline-flex h-10 items-center rounded-md bg-brand-700 px-4 text-[13px] font-medium text-white hover:bg-brand-900">Ir a Facturas</button>
        ) : null}
      </div>
      {f.action === "go_hoy" ? <p className="mt-1.5 text-xs text-ink-muted">Lo que falta se marca en Facturas (cobros) y en Mi plata (transferencias).</p> : null}
      {f.action === "mark_distributed" ? <p className="mt-1.5 text-xs text-ink-muted">Cuando Sebastián y Tatiana se repartan la plata, márcalo abajo, en «Reparto de la ganancia».</p> : null}
      {error ? <p role="alert" className="mt-1.5 text-xs text-bad">{error}</p> : null}
    </Panel>
  );
}

function Sale({ f, c, reload, patch, navigate }: { f: VentaFicha; c: OcCase; reload: () => void; patch: PatchFicha; navigate: Navigate }) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-start justify-between gap-x-5 gap-y-2">
        <div className="min-w-0">
          <h2 className="text-[22px] font-bold leading-tight tracking-tight">{saleName(c)}</h2>
          <p className="text-[13px] text-ink-muted">{[c.org_name ? c.title : null, c.closed_on ? `ganada el ${fmtDate(c.closed_on)}` : null].filter(Boolean).join(" · ")}</p>
        </div>
        {c.terminada ? <Badge tone="good">Terminada</Badge> : <Badge tone="info">En curso</Badge>}
      </div>
      <Falta c={c} onChanged={reload} navigate={navigate} />
      <div className="grid items-start gap-4 min-[900px]:grid-cols-[1.25fr_1fr]">
        <div className="grid min-w-0 gap-4">
          <LaPlata f={f} c={c} reload={reload} patch={patch} />
          <Reparto f={f} c={c} reload={reload} patch={patch} />
        </div>
        <div className="grid min-w-0 gap-4">
          <Panel title="Camino de la venta"><PipelineVertical steps={c.steps} /></Panel>
          <Panel title="Papeles"><Papeles c={c} onChanged={reload} /></Panel>
        </div>
      </div>
      {f.timeline.length > 0 ? (
        <details className="rounded-lg border border-line bg-canvas-raised px-[18px] py-3 text-[13px]">
          <summary className="cursor-pointer font-semibold text-accent">Fechas de la venta</summary>
          <ol className="mt-2 flex flex-col gap-1" data-testid="venta-timeline">
            {f.timeline.map((s, i) => (
              <li key={`${s.date}-${i}`} className={`flex flex-wrap gap-x-3 ${s.estimated ? "italic text-ink-muted" : ""}`}>
                <span className="w-28 shrink-0">{fmtDate(s.date)}</span>
                <span>{s.label}{s.amount != null ? ` ${clp(s.amount)}` : ""}{s.estimated ? " (estimado)" : ""}</span>
              </li>
            ))}
          </ol>
        </details>
      ) : null}
      {faltasOf(f.warnings, f.cost.kind, { facturado: f.facturado, total: f.sale?.total }).length > 0 ? (
        <Panel title="Qué falta en las cuentas">
          <ul className="space-y-2" data-testid="venta-warnings">
            {faltasOf(f.warnings, f.cost.kind, { facturado: f.facturado, total: f.sale?.total }).map((x) => (
              <li key={x.text} className="rounded-md border border-warn/40 bg-warn-bg/40 px-3 py-2 text-[13px]">
                <p className="font-semibold text-warn">{x.text}</p>
                {x.fix ? <p className="text-[12px] text-ink-muted">{x.fix}</p> : null}
                {x.go ? <button type="button" onClick={() => navigate(x.go === "gastos" ? "fin-gastos" : "fin-facturas")} className="mt-1 text-[12px] font-medium text-accent underline underline-offset-2">{x.go === "gastos" ? "Ir a Gastos" : "Ir a Facturas"}</button> : null}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}

/** A sale opened over the new tabs: the whole ficha (money, share-out, path, documents) in one side sheet. */
export function VentaFichaDrawer({ id, navigate, onClose }: { id: string; navigate: Navigate; onClose: () => void }) {
  const [ficha, reloadFicha, , patchFicha] = useResource(() => fetchFinanceVenta(id), [id]);
  const [sales, reloadSales] = useResource(fetchFinanceOcs);
  const reload = () => { reloadFicha(); reloadSales(); };
  const f = ficha.kind === "ready" ? ficha.data : null;
  const c = sales.kind === "ready" ? sales.data.items.find((x) => x.opportunity_id === id) : undefined;
  return (
    <Drawer open onClose={onClose} width="wide" title={c ? saleName(c) : f?.org_name ?? "Venta"} subtitle={f ? `${f.title}${f.closed_on ? ` · ganada el ${fmtDate(f.closed_on)}` : ""}` : undefined}>
      <ResourceGate state={ficha} reload={reloadFicha} errorTitle="No se pudo cargar la venta (¿ya está ganada?)">
        {(fi) => (
          <ResourceGate state={sales} reload={reloadSales} errorTitle="No se pudieron cargar los pasos de la venta">
            {(data) => {
              const cc = data.items.find((x) => x.opportunity_id === id);
              return cc ? <Sale f={fi} c={cc} reload={reload} patch={patchFicha} navigate={navigate} /> : <EmptyState title="Esta venta no está en la lista">Solo aparecen las ventas ganadas.</EmptyState>;
            }}
          </ResourceGate>
        )}
      </ResourceGate>
    </Drawer>
  );
}
