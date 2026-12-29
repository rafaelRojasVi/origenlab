/** «Hay que pagar ahora» → one supplier order: its papers, who it is for and what comes back, where to pay, and how Sebastián pays it. */
import { useRef, useState, type ReactNode } from "react";
import { keyAfterFailure, newCaseCommandKey } from "../../caseCommands";
import { crmHash } from "../../crmRoute";
import { Badge, Button, Drawer, FormField, TextareaInput, TextInput, toast } from "../../ui";
import type { HoyPart, HoyTransfer, Payee, VentaFicha } from "../financeApi";

/** The few figures of a sale that «Para quién es y cuánta plata vuelve» reads: a `VentaFicha` has them, so has the new Finanzas' own sale. */
export type VentaCobro = Pick<VentaFicha, "case_id" | "cobrado" | "por_cobrar"> & { sale: { total: number } | null };
import { foreignText, owedForeign, supplierOf } from "../HoyColumns";
import { shortDate } from "../hoyFormat";
import { DayInput } from "./DayInput";
import { DocCell } from "./DocCell";
import { attachDocument, DOC_ACCEPT, docProblem } from "./docsApi";
import { DocViewer } from "./DocViewer";
import { FormSheet } from "./FormSheet";
import { plainError } from "./plainError";
import { payOrdersByPartner, upsertSupplierPayee, type FinDocument } from "./plataApi";
import { clp } from "./plataCalc";
import { amountEcho } from "./TransferSheet";

const link = "font-medium text-accent underline underline-offset-2";

/** The parts of some orders by case, each sale once: what we pay for it and, from Ventas, what the client pays and what is left to collect. */
export function casosDe(parts: HoyPart[], ventas: VentaCobro[] | null) {
  const byCase = new Map<string, { key: string; case_id: string | null; label: string; parts: HoyPart[]; venta: VentaCobro | null }>();
  for (const p of parts) {
    const key = p.case_id ?? `sin-venta-${p.order_id}`;
    const row = byCase.get(key) ?? { key, case_id: p.case_id, label: p.label, parts: [], venta: ventas?.find((v) => v.case_id === p.case_id) ?? null };
    row.parts.push(p);
    byCase.set(key, row);
  }
  const rows = [...byCase.values()].map((r) => ({ ...r, clp: r.parts.reduce((a, p) => a + p.amount_clp, 0), foreign: owedForeign(r.parts) }));
  const sum = (f: (v: VentaCobro) => number) => rows.reduce((a, r) => a + (r.venta ? f(r.venta) : 0), 0);
  return { rows, total: { clp: rows.reduce((a, r) => a + r.clp, 0), venta: sum((v) => v.sale?.total ?? 0), cobrado: sum((v) => v.cobrado), falta: sum((v) => v.por_cobrar ?? 0) } };
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section aria-label={title} className="border-t border-line pt-4 first:border-t-0 first:pt-0">
      <h3 className="mb-2 text-[13px] font-semibold text-ink">{title}</h3>
      {children}
    </section>
  );
}

const copy = (text: string) => void navigator.clipboard?.writeText(text).then(() => toast("Datos copiados", "good"), () => toast("No se pudo copiar", "bad"));

/** How the new Finanzas saves through its store (one reload, one toast with «Deshacer»). Without it the sheets call the API themselves, as the current Finanzas does. Each answers true when the save went through. */
export interface PagarStore {
  pagar: (a: { to: "empresa" | "proveedor"; fecha: string; monto: number; archivo: File | null }) => Promise<boolean>;
  payee: (a: { supplierKey: string; nombre: string; details: string; version: number | null; antes: string | null }) => Promise<boolean>;
  adjuntar: (orderId: string, f: File) => Promise<boolean>;
  /** «¿Lo pagó Tatiana?»: opens the registration of her payment instead of the old Gastos page. */
  tatiana?: () => void;
}

type View = { k: "main" } | { k: "doc"; docs: FinDocument[]; id: string } | { k: "payee"; nosotros: boolean } | { k: "pay"; to: "empresa" | "proveedor" };

export function PagarSheet({ item, ventas, nosotros = null, today, onClose, onDone, store }: {
  item: HoyTransfer;
  ventas: VentaCobro[] | null;
  nosotros?: Payee | null;
  today: string;
  onClose: () => void;
  /** Something was saved: reload what the sheet shows. */
  onDone: () => void;
  store?: PagarStore;
}) {
  const [view, setView] = useState<View>({ k: "main" });
  const [attaching, setAttaching] = useState(false);
  const who = supplierOf(item.supplier);
  const back = () => setView({ k: "main" });
  const { rows, total } = casosDe(item.parts, ventas);
  const foreign = owedForeign(item.parts);

  const attach = async (orderId: string, f: File) => {
    const problem = docProblem(f);
    if (problem) { toast(problem, "bad"); return; }
    setAttaching(true);
    if (store) { await store.adjuntar(orderId, f); setAttaching(false); return; }
    try { await attachDocument("supplier_order", orderId, f, "oc"); toast("Archivo adjuntado", "good"); onDone(); }
    catch (e) { toast(plainError(e), "bad"); }
    finally { setAttaching(false); }
  };

  if (view.k === "doc") return <DocViewer title={item.supplier} docs={view.docs} docId={view.id} onSelect={(id) => setView({ ...view, id })} onClose={back} />;
  if (view.k === "payee") {
    return <PayeeSheet supplierKey={view.nosotros ? "nosotros" : item.supplier_key} payee={view.nosotros ? nosotros : item.payee}
      title={view.nosotros ? "Datos de nuestra cuenta" : `Datos para pagar a ${who}`} label={view.nosotros ? "Datos para pagarnos" : `Datos para pagar a ${who}`}
      saved={view.nosotros ? "Datos guardados: aparecen en el mensaje para Sebastián." : `Datos de ${who} guardados: aparecen en cada uno de sus pedidos.`}
      store={store} nombre={view.nosotros ? "nosotros" : who} onClose={back} onDone={() => { onDone(); back(); }} />;
  }
  if (view.k === "pay") return <PaySheet item={item} who={who} to={view.to} today={today} store={store} onClose={back} onDone={() => { onDone(); onClose(); }} />;

  const approx = rows.some((r) => r.foreign.length) ? "≈ " : "";
  return (
    <Drawer open onClose={onClose} title={item.supplier} width="wide"
      subtitle={<span className="inline-flex flex-wrap items-center gap-1.5">Pedido el {shortDate(item.ordered_on, 0)} <Badge tone="warn" glyph={false}>Sin pagar</Badge>
        {item.source === "anotado_a_mano" ? <Badge tone="neutral" glyph={false}>Estimado</Badge> : null}
        <b className="tabular-nums text-ink">{foreign.length ? `${foreignText(foreign)} ≈ ${clp(item.amount_clp)}` : clp(item.amount_clp)}</b></span>}>
      <div className="space-y-5 text-[13px] text-ink-muted">
        <Section title="Papeles">
          <ul className="space-y-1.5">
            {item.parts.map((p) => (
              <li key={p.order_id} className="flex items-center justify-between gap-3">
                <span className="min-w-0 truncate text-ink">{p.label}</span>
                <span className="shrink-0"><DocCell docs={p.documents ?? []} disabled={attaching} onOpen={(d) => setView({ k: "doc", docs: p.documents ?? [], id: d.id })} onAttach={(f) => void attach(p.order_id, f)} /></span>
              </li>
            ))}
          </ul>
        </Section>

        <Section title="Para quién es y cuánta plata vuelve">
          <div className="-mx-1 overflow-x-auto">
            <table className="w-full min-w-[520px] text-[13px] tabular-nums">
              <thead className="text-left text-[12px] text-ink-muted">
                <tr><th className="px-1 py-1 font-medium">Caso</th><th className="px-1 py-1 text-right font-medium">Le pagamos</th>
                  <th className="px-1 py-1 text-right font-medium">El cliente paga (con IVA)</th><th className="px-1 py-1 text-right font-medium">Ya cobrado</th><th className="px-1 py-1 text-right font-medium">Falta cobrar</th></tr>
              </thead>
              <tbody className="text-ink">
                {rows.map((r) => (
                  <tr key={r.key} className="border-t border-line align-top">
                    <td className="px-1 py-1.5">{r.case_id ? <a className={link} href={crmHash("fin-casos", r.case_id)}>{r.label}</a> : <span>{r.label} <span className="text-ink-faint">(sin venta)</span></span>}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">{r.foreign.length ? <>{foreignText(r.foreign)}<span className="block text-[12px] text-ink-muted">≈ {clp(r.clp)}</span></> : clp(r.clp)}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">{r.venta?.sale ? clp(r.venta.sale.total) : "—"}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">{r.venta ? clp(r.venta.cobrado) : "—"}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right font-semibold">{r.venta?.por_cobrar != null ? clp(r.venta.por_cobrar) : "—"}</td>
                  </tr>
                ))}
              </tbody>
              {rows.length > 1 ? (
                <tfoot className="border-t-2 border-line-strong font-semibold text-ink">
                  <tr><td className="px-1 py-1.5">Total</td><td className="whitespace-nowrap px-1 py-1.5 text-right">{approx}{clp(total.clp)}</td><td className="whitespace-nowrap px-1 py-1.5 text-right">{clp(total.venta)}</td>
                    <td className="whitespace-nowrap px-1 py-1.5 text-right">{clp(total.cobrado)}</td><td className="whitespace-nowrap px-1 py-1.5 text-right">{clp(total.falta)}</td></tr>
                </tfoot>
              ) : null}
            </table>
          </div>
          {ventas === null ? <p className="mt-1.5">Cargando las ventas…</p> : null}
        </Section>

        <Section title={`Datos para pagar a ${who}`}>
          {item.payee ? (
            <>
              <p className="whitespace-pre-wrap rounded-md border border-line bg-canvas px-3 py-2 text-ink">{item.payee.details}</p>
              <div className="mt-1.5 flex gap-4">
                <button type="button" className={link} onClick={() => copy(item.payee!.details)}>Copiar los datos</button>
                <button type="button" className={link} onClick={() => setView({ k: "payee", nosotros: false })}>Cambiar los datos</button>
              </div>
            </>
          ) : (
            <div className="rounded-md border border-dashed border-line-strong px-3 py-3">
              <p>Todavía no tenemos los datos para pagar a {who}: pídeselos y escríbelos una vez, quedan para todos sus pedidos.</p>
              <Button className="mt-2" onClick={() => setView({ k: "payee", nosotros: false })}>Escribir los datos de {who}</Button>
            </div>
          )}
        </Section>

        <Section title="Cómo se paga">
          {item.held_clp ? (
            <p>Sebastián ya transfirió {clp(item.held_clp)} para {item.parts.length === 1 ? "este pedido" : "estos pedidos"} (por confirmar en Mi plata). Falta pagarle a {who}.</p>
          ) : <div className="grid gap-3 sm:grid-cols-2">
            <div className="rounded-lg border border-line px-3 py-3">
              <h4 className="font-semibold text-ink">Sebastián nos transfiere</h4>
              <p className="mt-0.5">Él transfiere a nuestra cuenta y nosotros le pagamos al proveedor.</p>
              {nosotros ? (
                <p className="mt-1.5 whitespace-pre-wrap text-[12px]">{nosotros.details} <button type="button" className={link} onClick={() => setView({ k: "payee", nosotros: true })}>Cambiar</button></p>
              ) : <button type="button" className={`${link} mt-1.5 block`} onClick={() => setView({ k: "payee", nosotros: true })}>Escribir nuestros datos</button>}
              <Button variant="primary" className="mt-2.5 w-full" onClick={() => setView({ k: "pay", to: "empresa" })}>Sebastián nos transfirió</Button>
            </div>
            <div className="rounded-lg border border-line px-3 py-3">
              <h4 className="font-semibold text-ink">Sebastián paga directo (Wise)</h4>
              <p className="mt-0.5">Él le paga desde su Wise a {who}, con los datos de arriba.</p>
              <Button variant="primary" className="mt-2.5 w-full" onClick={() => setView({ k: "pay", to: "proveedor" })}>Sebastián pagó directo</Button>
            </div>
          </div>}
          <p className="mt-3">¿Lo pagó Tatiana con plata de la empresa? {store?.tatiana ? <button type="button" className={link} onClick={store.tatiana}>Registrar su pago</button> : <a className={link} href={crmHash("fin-gastos", item.parts[0]?.order_id ?? null)}>Marcar pagado</a>}</p>
        </Section>
      </div>
    </Drawer>
  );
}

export function PayeeSheet({ supplierKey, payee, title, label, saved, onClose, onDone, store, nombre = supplierKey }: {
  supplierKey: string; payee: Payee | null; title: string; label: string; saved: string; onClose: () => void; onDone: () => void; store?: PagarStore; nombre?: string;
}) {
  const [text, setText] = useState(payee?.details ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());  // kept after a lost answer (the retry is not a second save), renewed after a refusal
  const save = async () => {
    setBusy(true); setError(null);
    if (store) { const ok = await store.payee({ supplierKey, nombre, details: text, version: payee?.version ?? null, antes: payee?.details ?? null }); if (ok) onDone(); else setBusy(false); return; }
    try {
      await upsertSupplierPayee({ supplier_key: supplierKey, details: text.trim(), ...(payee ? { expected_version: payee.version } : {}),
        note: payee ? "Cambiados desde «Hay que pagar»." : "Escritos desde «Hay que pagar»." }, key.current);
      toast(saved, "good");
      onDone();
    } catch (e) { key.current = keyAfterFailure(e, key.current); setError(plainError(e)); setBusy(false); }
  };
  return (
    <FormSheet title={title} subtitle="Se escriben una vez y quedan para todos los pedidos." onClose={onClose} onSubmit={() => void save()} busy={busy} canSubmit={!!text.trim()} error={error}>
      <FormField label={label} htmlFor="pg-payee" required hint="A nombre de, banco, SWIFT o ABA, número de cuenta y qué poner en la referencia.">
        <TextareaInput id="pg-payee" value={text} onChange={setText} rows={6} maxLength={2000} />
      </FormField>
    </FormSheet>
  );
}

export function PaySheet({ item, who, to, today, onClose, onDone, store }: { item: HoyTransfer; who: string; to: "empresa" | "proveedor"; today: string; onClose: () => void; onDone: () => void; store?: PagarStore }) {
  const direct = to === "proveedor";
  const [date, setDate] = useState(today);
  const [amount, setAmount] = useState(direct ? "" : String(item.amount_clp));
  const [file, setFile] = useState<File | null>(null);
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());  // kept after a lost answer (the retry is not a second entrega), renewed after a refusal
  const a = amountEcho(amount);
  const future = date > today;
  const far = direct && a.value !== null && Math.abs(a.value - item.amount_clp) > item.amount_clp / 4;  // a typo would rewrite the cost of the sale
  const save = async () => {
    if (a.value === null) return;
    setBusy(true); setError(null);
    if (store) { const ok = await store.pagar({ to, fecha: date, monto: a.value, archivo: file }); if (ok) onDone(); else setBusy(false); return; }
    try {
      const out = await payOrdersByPartner({ order_ids: item.parts.map((p) => p.order_id), paid_to: to, transferred_on: date, amount_clp: a.value,
        note: direct ? `Sebastián pagó directo a ${who}, desde «Hay que pagar».` : `Sebastián transfirió para pagar a ${who}, desde «Hay que pagar».` }, key.current);
      let msg = direct ? `Registrado: ${who} pagado por Sebastián. Su entrega queda por confirmar.` : "Entrega de Sebastián registrada y asignada a estos pedidos. Queda por confirmar.";
      if (file) {
        try { await attachDocument("partner_transfer", out.transfer_id, file, "comprobante"); }
        catch { msg += " El comprobante no se subió: adjúntalo en Mi plata."; }
      }
      toast(msg, "good");
      onDone();
    } catch (e) { key.current = keyAfterFailure(e, key.current); setError(plainError(e)); setBusy(false); }
  };
  return (
    <FormSheet title={direct ? "Sebastián pagó directo" : "Sebastián nos transfirió"} subtitle={`${item.supplier} · ${item.parts.length === 1 ? "1 pedido" : `${item.parts.length} pedidos`}`}
      onClose={onClose} onSubmit={() => void save()} submitLabel="Registrar" busy={busy} canSubmit={a.value !== null && !future && !!date} error={error}>
      <FormField label="Fecha" htmlFor="pg-date" required error={future ? "La fecha no puede ser futura." : null}>
        <DayInput id="pg-date" value={date} onChange={setDate} invalid={future} />
      </FormField>
      <FormField label={direct ? "Pesos que salieron de su cuenta (lo que cobró Wise)" : "Monto que transfirió (pesos)"} htmlFor="pg-amount" required error={a.error}
        hint={[a.echo ? `${a.echo}.` : item.parts.length > 1 ? `Se reparte entre los ${item.parts.length} pedidos según lo que debe cada uno.` : "Sin decimales.",
          direct ? `Estimado ≈ ${clp(item.amount_clp)}.` : ""].filter(Boolean).join(" ")}>
        <TextInput id="pg-amount" value={amount} onChange={setAmount} placeholder="250.000" invalid={!!a.error} describedBy="pg-amount-error" />
        {far ? <p className="mt-1 text-[12px] font-medium text-warn" aria-live="polite">Es muy distinto del estimado: revisa el monto antes de registrar.</p> : null}
      </FormField>
      <FormField label={direct ? "Comprobante de Wise (opcional)" : "Comprobante (opcional)"} htmlFor="pg-file">
        <div className="flex items-center gap-2 text-[13px]">
          <Button onClick={() => pick.current?.click()}>{file ? "Cambiar archivo" : "Elegir archivo"}</Button>
          <span className="min-w-0 truncate text-ink-muted">{file ? file.name : "Ninguno"}</span>
        </div>
        <input ref={pick} id="pg-file" type="file" accept={DOC_ACCEPT} className="hidden"
          onChange={(e) => { const f = e.target.files?.[0] ?? null; e.target.value = ""; const problem = f ? docProblem(f) : null; setError(problem); setFile(problem ? null : f); }} />
      </FormField>
    </FormSheet>
  );
}
