/**
 * «Importaciones» — Finanzas › Contabilidad. One card per envío (a customs declaration and the freight around it):
 * what the goods were, what it cost to bring them, what the quotes had estimated, and «Asignar a ventas», which
 * says which sales (cases) each document paid for. The grouping and the comparison come from the API
 * (`finance/importaciones.py`); the drawer only splits the shares.
 */
import { useMemo, useRef, useState } from "react";
import { useMayRunCaseCommands, keyAfterFailure, newCaseCommandKey } from "../caseCommands";
import { fetchPipeline } from "../crmApi";
import type { OpportunityCardData } from "../crmTypes";
import { formatMoney } from "../money";
import { Badge, Button, Drawer, ResourceGate, SearchInput, fmtDate, toast } from "../ui";
import { useResource } from "../useResource";
import { allocatePurchase, fetchFinanceImportaciones, financeRefusal, reclassifyPurchase, type Envio, type GastoDocument } from "./financeApi";
import { costLine, defaultShares, estimateLine } from "./importaciones";

const clp = (n: number) => formatMoney(String(Math.round(n)), "CLP") ?? "—";
const DOC_LABEL: Record<string, string> = { importacion: "DIN", flete: "Flete", mercaderia: "Mercadería" };
const INPUT = "h-9 w-20 rounded-lg border border-line-strong bg-raised px-2 text-right text-sm text-ink focus:border-accent focus:outline-none";
const KIND_TITLE: Record<Envio["kind"], string> = { envio: "Envío", flete_suelto: "Flete sin declaración cercana", mercaderia: "Compra local" };

const caseLabel = (c: OpportunityCardData): string =>
  [c.latest_revision?.quote_number ?? c.quote_numbers[0], c.organization?.name, c.title].filter(Boolean).join(" · ");
/** Won or open (every stage but lost / abandoned). */
const takesCosts = (c: OpportunityCardData) => c.stage !== "lost" && c.stage !== "abandoned";
const saleNet = (c: OpportunityCardData): number | null => {
  const m = c.money?.find((x) => x.currency === "CLP");
  return m ? Math.round(Number(m.net_total)) || null : null;
};

/**
 * The new Finanzas hands in its own saves, so each one goes through its store (one reload of the panel, a toast with «Deshacer»); without it
 * (the old page) the buttons post straight to the API as before.
 */
export interface ImportacionesStore {
  asignar: (docs: Array<{ id: string; nombre: string; antes: Array<{ opportunity_id: string; share: number }> }>, reparto: Array<{ opportunity_id: string; share: number }>) => Promise<boolean>;
  clasificar: (doc: { id: string; nombre: string }, a: "gasto" | "mercaderia") => Promise<boolean>;
}
const docNombre = (d: { classification: string; folio: number; supplier_name: string }) => `${DOC_LABEL[d.classification] ?? d.classification} ${d.supplier_name} folio ${d.folio}`;

interface Picked { id: string; label: string; net: number | null; pct: string }

function AsignarAVentas({ envio, onDone, store }: { envio: Envio; onDone: () => void; store?: ImportacionesStore }) {
  const [pipeline] = useResource(fetchPipeline);
  const cards = useMemo(() => (pipeline.kind === "ready" ? pipeline.data.items.filter(takesCosts) : []), [pipeline]);
  // Start from what is already assigned (the first document's allocations), else nothing.
  const [picked, setPicked] = useState<Picked[]>(() => {
    const first = envio.documents.find((d) => d.allocations.length > 0)?.allocations ?? [];
    return first.map((a) => ({ id: a.opportunity_id, label: a.title ?? a.opportunity_id,
      net: envio.cases.find((c) => c.opportunity_id === a.opportunity_id)?.sale_net ?? null, pct: String(Math.round(a.share * 100000) / 1000) }));
  });
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keys = useRef<Record<string, string>>({});
  const q = query.trim().toLowerCase();
  const matches = useMemo(() => (q ? cards : []).filter((c) => !picked.some((p) => p.id === c.opportunity_id)
    && [c.title, c.organization?.name ?? "", ...c.quote_numbers].some((s) => s.toLowerCase().includes(q))).slice(0, 8), [cards, picked, q]);

  const resplit = (list: Picked[]) => {
    const pcts = defaultShares(list.map((p) => p.net));
    return list.map((p, i) => ({ ...p, pct: String(pcts[i]) }));
  };
  const add = (c: OpportunityCardData) => { setPicked((l) => resplit([...l, { id: c.opportunity_id, label: caseLabel(c), net: saleNet(c), pct: "" }])); setQuery(""); };
  const remove = (id: string) => setPicked((l) => resplit(l.filter((p) => p.id !== id)));
  const total = picked.reduce((a, p) => a + (Number(p.pct.replace(",", ".")) || 0), 0);

  async function save() {
    if (total > 100.0001) { setError("Los porcentajes suman más de 100."); return; }
    setBusy(true);
    setError(null);
    try {
      const allocations = picked.map((p) => ({ opportunity_id: p.id, share: Math.round(Number(p.pct.replace(",", ".")) * 1000) / 100000 }));
      if (allocations.some((a) => !(a.share > 0))) { setError("Cada venta necesita un porcentaje mayor que 0."); return; }
      if (store) {
        const ok = await store.asignar(envio.documents.map((d) => ({ id: d.document_id, nombre: docNombre(d), antes: d.allocations.map((a) => ({ opportunity_id: a.opportunity_id, share: a.share })) })), allocations);
        if (ok) onDone(); else setError("No se guardó: lee el aviso y vuelve a intentarlo.");
        return;
      }
      for (const d of envio.documents) {
        const key = (keys.current[d.document_id] ??= newCaseCommandKey());
        try {
          await allocatePurchase({ purchase_document_id: d.document_id, allocations }, key);
          delete keys.current[d.document_id];
        } catch (err) {
          keys.current[d.document_id] = keyAfterFailure(err, key);
          throw err;
        }
      }
      toast("Asignado a las ventas");
      onDone();
    } catch (err) {
      setError(financeRefusal(err)?.message ?? (err instanceof Error ? err.message : "Error al guardar"));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-4 p-4">
      <p className="text-[13px] text-ink-muted">
        Elige las ventas (ganadas o abiertas) a las que sirvió este envío. Cada documento se reparte con los mismos porcentajes;
        por defecto, en proporción a la venta neta de cada una.
      </p>
      <SearchInput value={query} onChange={setQuery} placeholder="Número, institución o título…" label="Buscar venta" />
      {q && !busy && (matches.length === 0 ? <p className="text-[13px] text-ink-muted">Ninguna venta coincide.</p> : (
        <ul className="flex flex-col gap-px">
          {matches.map((c) => (
            <li key={c.opportunity_id}>
              <button type="button" className="block min-h-9 w-full rounded-md px-2 py-1.5 text-left text-[13px] hover:bg-sunken disabled:opacity-50" disabled={busy} onClick={() => add(c)}>{caseLabel(c)}</button>
            </li>
          ))}
        </ul>
      ))}
      <ul className="flex flex-col gap-2" aria-label="Ventas elegidas">
        {picked.map((p) => (
          <li key={p.id} className="flex items-center gap-2 text-[13px]">
            <span className="min-w-0 flex-1">{p.label}{p.net ? <span className="block text-xs text-ink-muted">venta neta {clp(p.net)}</span> : null}</span>
            <input className={INPUT} inputMode="decimal" aria-label={`Porcentaje de ${p.label}`} value={p.pct} disabled={busy}
              onChange={(e) => setPicked((l) => l.map((x) => (x.id === p.id ? { ...x, pct: e.target.value } : x)))} />
            <span>%</span>
            <Button type="button" variant="quiet" disabled={busy} aria-label={`Quitar ${p.label}`} onClick={() => remove(p.id)}>Quitar</Button>
          </li>
        ))}
      </ul>
      {picked.length > 0 && <p className={`text-[13px] ${total > 100.0001 ? "text-bad" : "text-ink-muted"}`}>Suma: {Math.round(total * 10) / 10} %</p>}
      {error && <p className="text-sm text-bad">{error}</p>}
      <div><Button type="button" variant="primary" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : picked.length === 0 ? "Dejar sin asignar" : "Guardar"}</Button></div>
    </div>
  );
}

/** One reclassification: «No es gasto: es mercadería» (from a gasto) or «Es un gasto» (back). The API refuses a gasto that is assigned to a sale. */
function ReclassifyButton({ id, nombre, to, label, onDone, store }: { id: string; nombre: string; to: "gasto" | "mercaderia"; label: string; onDone: () => void; store?: ImportacionesStore }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const key = useRef(newCaseCommandKey());
  async function run() {
    setBusy(true);
    setError(null);
    try {
      if (store) {
        if (await store.clasificar({ id, nombre }, to)) onDone(); else setError("No se guardó: lee el aviso y vuelve a intentarlo.");
        return;
      }
      await reclassifyPurchase({ purchase_document_id: id, classification: to,
        note: to === "gasto" ? "Corregido en Importaciones: es un gasto." : "Corregido en Importaciones: no es gasto, es mercadería." }, key.current);
      key.current = newCaseCommandKey();
      toast(to === "gasto" ? "Ahora es un gasto." : "Ahora es mercadería: ya se puede asignar a una venta.");
      onDone();
    } catch (err) {
      key.current = keyAfterFailure(err, key.current);
      setError(financeRefusal(err)?.message ?? (err instanceof Error ? err.message : "No se pudo cambiar"));
    } finally {
      setBusy(false);
    }
  }
  return (
    <span className="inline-flex flex-col items-end gap-0.5">
      <Button type="button" variant="quiet" disabled={busy} busy={busy} busyLabel="Cambiando…" onClick={() => void run()}>{label}</Button>
      {error && <span role="alert" className="text-xs text-bad">{error}</span>}
    </span>
  );
}

function GastosReclasificables({ docs, may, reload, store }: { docs: GastoDocument[]; may: boolean; reload: () => void; store?: ImportacionesStore }) {
  if (docs.length === 0) return null;
  return (
    <details className="rounded-lg border border-line px-3 py-2.5">
      <summary className="cursor-pointer text-[13px] font-semibold">Compras clasificadas como gasto ({docs.length})</summary>
      <p className="mt-2 text-[13px] text-ink-muted">Si un proveedor de mercadería quedó como gasto, no se puede asignar a una venta. Cámbialo aquí.</p>
      <ul className="mt-2 flex flex-col gap-1 text-[13px]" data-testid="gasto-docs">
        {docs.map((d) => (
          <li key={d.document_id} className="flex flex-wrap items-center justify-between gap-x-3">
            <span>{d.supplier_name} · folio {d.folio} · {fmtDate(d.issued_on)} · {clp(d.net_amount)} neto</span>
            {may && <ReclassifyButton id={d.document_id} nombre={`${d.supplier_name} folio ${d.folio}`} to="mercaderia" label="No es gasto: es mercadería" onDone={reload} store={store} />}
          </li>
        ))}
      </ul>
    </details>
  );
}

function EnvioCard({ envio, may, reload, store }: { envio: Envio; may: boolean; reload: () => void; store?: ImportacionesStore }) {
  const [open, setOpen] = useState(false);
  const estimate = estimateLine(envio, clp);
  return (
    <li className="flex flex-col gap-2 rounded-lg border border-line px-3 py-2.5" data-testid="envio-card">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <span className="text-[13px] font-semibold">{KIND_TITLE[envio.kind]} · {fmtDate(envio.date)}</span>
        {envio.kind === "envio" && envio.goods != null && <span className="text-[13px]">Mercadería {clp(envio.goods)}</span>}
      </div>
      <p className="text-[15px] font-semibold tracking-tight">{costLine(envio, clp)}</p>
      {estimate && <p className="text-[13px]">{estimate}</p>}
      <ul className="flex flex-col gap-0.5 text-[13px]">
        {envio.documents.map((d) => (
          <li key={d.document_id} className="flex flex-wrap items-center justify-between gap-x-3">
            <span>{DOC_LABEL[d.classification] ?? d.classification} · {d.supplier_name} · folio {d.folio} · {fmtDate(d.issued_on)}</span>
            <span className="flex items-center gap-2">
              {clp(d.net_amount)} neto
              {may && (d.classification === "mercaderia" || d.classification === "flete") && d.assigned_share <= 0
                && <ReclassifyButton id={d.document_id} nombre={docNombre(d)} to="gasto" label="Es un gasto" onDone={reload} store={store} />}
              {d.assigned_share <= 0 ? <Badge tone="warn">sin asignar</Badge>
                : <span className="text-xs text-ink-muted">{d.allocations.map((a) => `${a.title ?? "caso"} ${Math.round(a.share * 1000) / 10} %`).join(" · ")}</span>}
            </span>
          </li>
        ))}
      </ul>
      {may && <div><Button type="button" variant="secondary" onClick={() => setOpen(true)}>Asignar a ventas</Button></div>}
      <Drawer open={open} onClose={() => setOpen(false)} title="Asignar a ventas" subtitle={`${KIND_TITLE[envio.kind]} del ${fmtDate(envio.date)}`}>
        {open && <AsignarAVentas envio={envio} store={store} onDone={() => { setOpen(false); reload(); }} />}
      </Drawer>
    </li>
  );
}

export function ImportacionesSection({ store }: { store?: ImportacionesStore } = {}) {
  const [state, reload] = useResource(fetchFinanceImportaciones);
  const may = useMayRunCaseCommands();
  return (
    <section className="flex flex-col gap-3 rounded-xl border border-line bg-raised px-4 pb-4 pt-3.5" aria-labelledby="importaciones">
      <h2 id="importaciones" className="text-[15px] font-bold">Importaciones</h2>
      <ResourceGate state={state} reload={reload} errorTitle="No se pudieron cargar las importaciones">
        {(data) => (
          <>
            <p className="text-[13px] text-ink-muted">
              {data.envios.length === 0 ? "No hay compras de importación, fletes ni mercadería en los últimos 12 meses."
                : data.unassigned_documents > 0 ? `${data.unassigned_documents} documentos sin asignar a una venta: sin eso, la ficha de cada venta usa el costo estimado.`
                  : "Todos los documentos están asignados a una venta."}
            </p>
            <ul className="flex flex-col gap-2.5">{data.envios.map((e) => <EnvioCard key={e.id} envio={e} may={may} reload={reload} store={store} />)}</ul>
            <GastosReclasificables docs={data.gasto_documents ?? []} may={may} reload={reload} store={store} />
          </>
        )}
      </ResourceGate>
    </section>
  );
}
