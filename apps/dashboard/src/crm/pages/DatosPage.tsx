import { useMemo, useRef, useState } from "react";
import { fetchReview, fetchWorkQueue } from "../crmApi";
import type { ReviewResponse, WorkQueueItem } from "../crmTypes";
import type { CrmSection, DatosTab } from "../crmRoute";
import {
  Badge,
  Button,
  EmptyState,
  ExternalLink,
  FormField,
  LocalDriveLink,
  PageHeader,
  Panel,
  ResourceGate,
  Segmented,
  Skeleton,
  StatLine,
  TextInput,
  TextareaInput,
  fmtDate,
  fmtInt,
  toast,
} from "../ui";
import { useAuthSession } from "../../context/AuthSessionContext";
import { useResource } from "../useResource";
import { newCaseCommandKey } from "../caseCommands";
import { DataHealth } from "./DataHealth";
import { MailRulesPanel } from "./MailRulesPanel";
import { QuoteReadingsPanel } from "./QuoteReadingsPanel";
import { ProvidersPage } from "./ProvidersPage";
import { DrivePage } from "./DrivePage";
import type { FinanceSettings } from "../finanzas/financeApi";
import { fetchFinanceSettings, setMonthlyTarget, setPartnerRule } from "../finanzas/financeApi";

const QUEUE_LABEL: Record<string, { label: string; action: string; blocking: boolean }> = {
  canonical_undetermined: { label: "Revisión canónica indeterminada", action: "Anular o reemplazar la revisión duplicada", blocking: true },
  shared_printed_number: { label: "Número impreso compartido", action: "Decidir a qué caso pertenece cada documento", blocking: true },
  case_without_institution: { label: "Caso sin institución", action: "Confirmar la institución solicitante", blocking: true },
  case_without_quote: { label: "Caso sin cotización enviada", action: "Registrar la cotización", blocking: false },
  unresolved_document: { label: "Documento sin resolver", action: "Resolver o rechazar la referencia", blocking: false },
  pending_evidence: { label: "Evidencia pendiente de revisión", action: "Revisar el registro", blocking: false },
};

const ASSERTION_LABEL: Record<string, string> = {
  supplier_candidate: "Candidatos de proveedor",
  organization_name: "Nombres de institución",
  contact_address: "Direcciones de contacto",
  document_reference: "Referencias a documentos",
};

const LEDGER_STATUS: Record<string, { label: string; tone: "warn" | "bad" | "neutral" }> = {
  held: { label: "Retenido por el owner", tone: "bad" },
  pending_organization_confirmation: { label: "Falta confirmar institución", tone: "warn" },
};

/** The tab badge counts what blocks the CRM. Pending evidence is the Gmail inflow's pile — it can
 *  run to hundreds a week and would drown the blockers — so it is shown inside the tab, not here.
 *  `counts` covers the whole queue, not just the page; without it only the page's items are known. */
export function blockingCount(queue: { items: WorkQueueItem[]; counts?: Record<string, number> }): number {
  if (queue.counts) {
    return Object.entries(queue.counts).reduce((n, [kind, c]) => (kind === "pending_evidence" ? n : n + c), 0);
  }
  return queue.items.filter((i) => i.kind !== "pending_evidence").length;
}

const TAB_LABEL: Record<DatosTab, string> = {
  bloqueos: "Bloqueos técnicos",
  no_importadas: "No importadas",
  evidencia: "Evidencia",
  estado: "Estado de los datos",
  acciones: "Acciones automáticas",
  proveedores: "Proveedores",
  drive: "Archivo Drive",
  // «decidir» is handled by OperacionesPage directly; DatosPage never renders it.
  decidir: "Por ordenar",
  meta: "Metas y socios",
};

/**
 * «Datos» (admin only): how the system is doing and its technical switches — the blockers that
 * are not a sales decision, archived quotations not imported, open evidence, data health, the
 * automatic mail actions, suppliers and the Drive archive. Anyone else sees one line and nothing
 * is read on their behalf.
 */
export function DatosPage({ navigate, tab }: { navigate: (s: CrmSection, id?: string | null, tab?: DatosTab) => void; tab?: DatosTab }) {
  const { session } = useAuthSession();
  const isAdmin = session.kind === "signed_in" && session.operator.role === "admin";
  if (!isAdmin) {
    return (
      <div className="space-y-3">
        <PageHeader title="Datos" />
        <p className="text-sm text-ink-muted">Sólo administración</p>
      </div>
    );
  }
  return <DatosBody navigate={navigate} initialTab={tab ?? "bloqueos"} />;
}

/** The technical views «Operaciones → Más → Técnico» keeps (admin only). */
export const TECHNICAL_TABS = ["bloqueos", "no_importadas", "evidencia", "estado", "acciones"] as const;

export function DatosBody({
  navigate,
  initialTab,
  embedded = false,
}: {
  navigate: (s: CrmSection, id?: string | null, tab?: DatosTab) => void;
  initialTab: DatosTab;
  /** Inside «Operaciones → Más → Técnico»: no page header, technical views only. */
  embedded?: boolean;
}) {
  const [queue, reloadQueue] = useResource(fetchWorkQueue);
  const [review, reloadReview] = useResource(fetchReview);
  const [tab, setTab] = useState<DatosTab>(initialTab);
  const tabs = embedded ? ([...TECHNICAL_TABS] as DatosTab[]) : (Object.keys(TAB_LABEL) as DatosTab[]);
  return (
    <div className="space-y-3">
      {embedded ? null : <PageHeader title="Datos" subtitle="Estado del sistema y ajustes técnicos. Sólo administración." />}
      <Segmented
        label={embedded ? "Vista técnica" : "Sección"}
        value={tab}
        onChange={setTab}
        options={tabs.map((value) => ({
          value,
          label: TAB_LABEL[value],
          count:
            value === "bloqueos" && queue.kind === "ready"
              ? blockingCount(queue.data)
              : value === "no_importadas" && review.kind === "ready"
                ? review.data.archived_not_in_crm.length
                : undefined,
        }))}
      />
      {tab === "acciones" ? (
        <>
          <MailRulesPanel />
          <QuoteReadingsPanel />
        </>
      ) : tab === "estado" ? (
        <DataHealth navigate={navigate} />
      ) : tab === "proveedores" ? (
        <ProvidersPage />
      ) : tab === "drive" ? (
        <DrivePage navigate={navigate} />
      ) : tab === "meta" ? (
        <FinanceSettingsPanel />
      ) : tab === "bloqueos" ? (
        <ResourceGate state={queue} reload={reloadQueue} skeleton={<Skeleton rows={5} />}>
          {(q) => <CrmQueue items={q.items} counts={q.counts} navigate={navigate} />}
        </ResourceGate>
      ) : (
        <ResourceGate state={review} reload={reloadReview} skeleton={<Skeleton rows={5} />}>
          {(r) => (tab === "no_importadas" ? <NotImported review={r} /> : <Evidence review={r} />)}
        </ResourceGate>
      )}
    </div>
  );
}

function CrmQueue({
  items,
  counts,
  navigate,
}: {
  items: WorkQueueItem[];
  counts?: Record<string, number>;
  navigate: (s: CrmSection, id?: string | null, tab?: DatosTab) => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  if (items.length === 0) return <EmptyState title="Sin bloqueos técnicos">Ningún caso ni cotización necesita una decisión.</EmptyState>;
  const meta = (kind: string, fallback: string) => QUEUE_LABEL[kind] ?? { label: kind, action: fallback, blocking: false };
  // Blockers one by one; everything else grouped by kind, so three decisions are not buried
  // under a hundred routine review rows.
  const blocking = items.filter((i) => meta(i.kind, i.next_action).blocking);
  const grouped = new Map<string, WorkQueueItem[]>();
  for (const i of items) {
    if (meta(i.kind, i.next_action).blocking) continue;
    grouped.set(i.kind, [...(grouped.get(i.kind) ?? []), i]);
  }
  return (
    <div className="space-y-3">
      <Panel
        title="Requieren una decisión"
        note="Se calculan de nuevo cada vez que abres esta página"
        aside={<Badge tone={blocking.length ? "bad" : "good"}>{blocking.length}</Badge>}
        bodyClassName="divide-y divide-line"
      >
        {blocking.length === 0 ? (
          <p className="px-3 py-3 text-xs text-ink-muted">Ningún bloqueo.</p>
        ) : (
          blocking.map((item, i) => <QueueRow key={`${item.kind}-${i}`} item={item} m={meta(item.kind, item.next_action)} navigate={navigate} />)
        )}
      </Panel>
      <Panel title="Pendientes de rutina" bodyClassName="divide-y divide-line">
        {[...grouped.entries()].map(([kind, rows]) => {
          const m = meta(kind, rows[0].next_action);
          const labels = new Map<string, number>();
          for (const r of rows) labels.set(r.label ?? "—", (labels.get(r.label ?? "—") ?? 0) + 1);
          const open = expanded === kind;
          return (
            <div key={kind}>
              <button
                type="button"
                aria-expanded={open}
                onClick={() => setExpanded(open ? null : kind)}
                className="flex w-full flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5 text-left hover:bg-canvas-sunken/40"
              >
                <Badge tone="warn">Pendiente</Badge>
                <span className="min-w-0 flex-1">
                  <span className="block text-[13px] font-medium text-ink">
                    {m.label} <span className="tabular-nums text-ink-muted">· {fmtInt(counts?.[kind] ?? rows.length)}</span>
                    {(counts?.[kind] ?? rows.length) > rows.length ? (
                      <span className="text-[11px] font-normal text-ink-faint"> · se muestran los {rows.length} más antiguos</span>
                    ) : null}
                  </span>
                  <span className="block text-[11px] text-ink-muted">
                    {[...labels.keys()].every((l) => l.length <= 24)
                      ? `${[...labels.entries()].map(([l, n]) => `${n} ${l}`).join(" · ")} — `
                      : ""}
                    siguiente: {m.action}
                  </span>
                </span>
                <span aria-hidden="true" className={`text-[10px] text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>▶</span>
              </button>
              {open ? (
                <div className="divide-y divide-line/70 border-t border-line/70 bg-canvas-sunken/40">
                  {rows.map((item, i) => <QueueRow key={i} item={item} m={m} navigate={navigate} />)}
                </div>
              ) : null}
            </div>
          );
        })}
      </Panel>
    </div>
  );
}

function QueueRow({
  item,
  m,
  navigate,
}: {
  item: WorkQueueItem;
  m: { label: string; action: string; blocking: boolean };
  navigate: (s: CrmSection, id?: string | null, tab?: DatosTab) => void;
}) {
  const oppId = item.subject_ids.opportunity_id;
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2.5">
      <Badge tone={m.blocking ? "bad" : "warn"}>{m.blocking ? "Bloquea" : "Pendiente"}</Badge>
      <div className="min-w-0 flex-1">
        <p className="truncate text-[13px] font-medium text-ink">
          {m.label}
          {item.label ? <span className="font-normal text-ink-muted"> · {item.label}</span> : null}
        </p>
        <p className="text-[11px] text-ink-muted">Siguiente: {m.action}</p>
      </div>
      {item.age_days !== null ? <span className="text-[11px] tabular-nums text-ink-faint">{item.age_days} d</span> : null}
      {oppId ? (
        <button
          type="button"
          onClick={() => navigate("oportunidades", oppId)}
          className="h-7 rounded-md border border-line px-2.5 text-xs font-medium text-ink hover:bg-canvas-sunken"
        >
          Ver caso
        </button>
      ) : null}
    </div>
  );
}

function NotImported({ review }: { review: ReviewResponse }) {
  const [status, setStatus] = useState<string>("all");
  const groups = useMemo(() => {
    const m: Record<string, number> = {};
    for (const d of review.archived_not_in_crm) m[d.ledger_crm_status ?? "unknown"] = (m[d.ledger_crm_status ?? "unknown"] ?? 0) + 1;
    return m;
  }, [review.archived_not_in_crm]);
  if (!review.drive_configured) {
    return <EmptyState title="Registros del archivo no cargados">Sin ellos no se puede saber qué cotizaciones archivadas faltan en el CRM.</EmptyState>;
  }
  const rows = review.archived_not_in_crm.filter((d) => status === "all" || (d.ledger_crm_status ?? "unknown") === status);
  return (
    <>
      <StatLine
        items={Object.entries(groups).map(([k, n]) => ({
          label: LEDGER_STATUS[k]?.label ?? "Sin estado en el registro",
          value: n,
        }))}
      />
      <Segmented
        label="Motivo"
        value={status}
        onChange={setStatus}
        options={[{ value: "all", label: "Todas" }, ...Object.keys(groups).map((k) => ({ value: k, label: LEDGER_STATUS[k]?.label ?? "Sin estado" }))]}
      />
      <Panel
        title="Archivo histórico de Drive pendiente de revisión"
        note="Estos PDF ya están archivados. Son una cola histórica independiente de las nuevas cotizaciones registradas desde Gmail; el motivo es la decisión documentada al archivar."
        bodyClassName="divide-y divide-line"
      >
        {rows.map((d) => {
          const st = LEDGER_STATUS[d.ledger_crm_status ?? ""];
          return (
            <div key={d.document_sha256} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-xs">
              <span className="w-24 shrink-0 font-semibold tabular-nums text-ink">
                {d.quote_number ?? "—"}
                {d.revision ? <span className="font-normal text-ink-faint"> r{d.revision}</span> : null}
              </span>
              <span className="min-w-0 flex-1 truncate text-ink-muted" title={d.original_filename ?? undefined}>
                {d.original_filename ?? d.document_sha256.slice(0, 16)}
              </span>
              <Badge tone={st?.tone ?? "neutral"}>{st?.label ?? "Sin estado en el registro"}</Badge>
              <LocalDriveLink href={d.file_url}>PDF</LocalDriveLink>
              {d.gmail_url ? <ExternalLink href={d.gmail_url}>Gmail</ExternalLink> : null}
            </div>
          );
        })}
      </Panel>
      <p className="text-xs text-ink-muted">
        La importación masiva histórica no está habilitada en esta pantalla: los registros
        retenidos por el owner y los que no tienen institución confirmada requieren revisión
        individual y controles contra duplicados. Las cotizaciones nuevas enviadas por Gmail
        se procesan en «Acciones automáticas»; no se importan aquí.
      </p>
    </>
  );
}

function Evidence({ review }: { review: ReviewResponse }) {
  return (
    <>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {review.open_assertions.map((a) => (
          <div key={`${a.kind}:${a.resolution}`} className="rounded-lg border border-line bg-canvas-raised px-3.5 py-3">
            <p className="text-[11px] font-medium uppercase tracking-wide text-ink-faint">{ASSERTION_LABEL[a.kind] ?? a.kind}</p>
            <p className="mt-1 text-2xl font-semibold tabular-nums text-ink">{fmtInt(a.count)}</p>
            <Badge tone={a.resolution === "ambiguous" ? "bad" : "warn"}>{a.resolution === "ambiguous" ? "Ambiguas" : "Sin resolver"}</Badge>
          </div>
        ))}
      </div>
      <Panel title="Nombres de institución ambiguos" bodyClassName="divide-y divide-line">
        {review.ambiguous_organizations.length === 0 ? (
          <p className="px-3 py-3 text-xs text-ink-muted">Ninguno.</p>
        ) : (
          review.ambiguous_organizations.map((a) => (
            <div key={a.assertion_id} className="px-3 py-2">
              <p className="text-[13px] font-medium text-ink">{a.value_norm}</p>
              {a.ambiguity_note ? <p className="text-[11px] text-ink-muted">{a.ambiguity_note}</p> : null}
            </div>
          ))
        )}
      </Panel>
      <p className="text-[11px] text-ink-faint">
        La revisión detallada de evidencia está en la pantalla «Revisión de evidencia» del panel anterior (<a className="underline" href="#/revision">#/revision</a>).
      </p>
    </>
  );
}

// ── «Metas y socios» finance-settings panel (admin only) ─────────────────────

export function FinanceSettingsPanel() {
  const [state, reload] = useResource(fetchFinanceSettings);
  return (
    <ResourceGate state={state} reload={reload} skeleton={<Skeleton rows={4} />} errorTitle="No se pudo leer ajustes de Finanzas">
      {(data) => (
        <div className="flex flex-col gap-5">
          <MetaForm current={data} onDone={reload} />
          <ReglaSociosForm current={data} onDone={reload} />
        </div>
      )}
    </ResourceGate>
  );
}

function MetaForm({ current, onDone }: { current: FinanceSettings; onDone: () => void }) {
  const isDefault = current.monthly_target.is_default;
  const [net, setNet] = useState(isDefault ? "" : String(current.monthly_target.net));
  const [month, setMonth] = useState(() => {
    const now = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago", year: "numeric", month: "2-digit" }).format(new Date());
    return now;
  });
  const [notes, setNotes] = useState(current.monthly_target.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newCaseCommandKey());

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    const n = parseFloat(net.replace(/\./g, "").replace(",", "."));
    if (!n || n <= 0) { setError("La meta debe ser mayor que 0."); return; }
    setBusy(true); setError(null);
    try {
      await setMonthlyTarget({ month: `${month}-01`, sales_target_net: Math.round(n), ...(notes.trim() ? { target_notes: notes.trim() } : {}) }, keyRef.current);
      toast("Meta mensual actualizada");
      onDone();
    } catch (err) {
      keyRef.current = newCaseCommandKey();
      setError(err instanceof Error ? err.message : "Error al guardar");
    } finally { setBusy(false); }
  }

  return (
    <Panel title="Meta mensual de ventas" note="Neto facturado. Se guarda por mes; si no se configura, se usa el default de $6 M.">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-3">
        <div className="flex flex-wrap gap-3">
          <FormField label="Mes" htmlFor="meta-month">
            <input type="month" id="meta-month" className="h-10 w-full rounded-lg border border-line-strong bg-raised px-3 text-sm text-ink focus:border-accent focus:outline-none" value={month} onChange={(e) => setMonth(e.target.value)} required disabled={busy} />
          </FormField>
          <FormField label="Meta neta (CLP)" htmlFor="meta-net" required>
            <input id="meta-net" type="number" min="1" step="1" value={net} onChange={(e) => setNet(e.target.value)} disabled={busy} required placeholder={isDefault ? String(current.monthly_target.net) : "Ej: 6000000"} className="w-full min-w-0 rounded-md border border-line bg-canvas-raised px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-50" />
          </FormField>
        </div>
        <FormField label="Notas" htmlFor="meta-notes">
          <TextareaInput id="meta-notes" value={notes} onChange={setNotes} disabled={busy} rows={2} placeholder="Opcional" />
        </FormField>
        {!isDefault && (
          <p className="text-xs text-ink-muted">Meta actual: <strong>{String(current.monthly_target.net)}</strong> para {fmtDate(current.monthly_target.month ?? "")}</p>
        )}
        {error && <p className="text-sm text-bad">{error}</p>}
        <div>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar meta"}</Button>
        </div>
      </form>
    </Panel>
  );
}

/** A stored ratio as the percent the operator types: 0.57 → «57», not 56.99999999999999. */
const pctText = (ratio: number) => String(Math.round(ratio * 100000) / 1000);

function ReglaSociosForm({ current, onDone }: { current: FinanceSettings; onDone: () => void }) {
  const existing = current.partner_rule;
  const [ruleName, setRuleName] = useState(existing?.rule_name ?? "actual_50_50");
  const [validFrom, setValidFrom] = useState(() => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santiago" }).format(new Date()));
  const [arriendo, setArriendo] = useState(String(existing?.arriendo_clp ?? 0));
  const [sueldo, setSueldo] = useState(String(existing?.sueldo_tatiana ?? 0));
  const [tasa, setTasa] = useState(existing?.tasa_sebastian != null ? pctText(existing.tasa_sebastian) : "");
  const [arrPct, setArrPct] = useState(pctText(existing?.arriendo_pct_empresa ?? 0.5));
  const [splitPct, setSplitPct] = useState(pctText(existing?.split_pct ?? 0.5));
  const [anticipo, setAnticipo] = useState(String(existing?.anticipo_min_net ?? 1_000_000));
  const [ruleNotes, setRuleNotes] = useState(existing?.notes ?? "");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const keyRef = useRef(newCaseCommandKey());

  const RULE_OPTIONS = [
    { value: "actual_50_50", label: "Actual 50/50" },
    { value: "opcion_a", label: "Opción A — Tatiana cubre arriendo" },
    { value: "opcion_b", label: "Opción B — Sueldo fijo + residual 50/50" },
    { value: "opcion_c", label: "Opción C — Sueldo mayor + residual 50/50" },
    { value: "opcion_d", label: "Opción D — Sebastián aporta capital" },
  ];

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      await setPartnerRule({
        valid_from: validFrom,
        rule_name: ruleName,
        arriendo_clp: parseInt(arriendo, 10) || 0,
        sueldo_tatiana: parseInt(sueldo, 10) || 0,
        ...(tasa ? { tasa_sebastian: parseFloat(tasa) / 100 } : {}),
        arriendo_pct_empresa: parseFloat(arrPct) / 100,
        split_pct: parseFloat(splitPct) / 100,
        ...(Number.isSafeInteger(Number(anticipo)) && Number(anticipo) > 0 ? { anticipo_min_net: Number(anticipo) } : {}),
        ...(ruleNotes.trim() ? { rule_notes: ruleNotes.trim() } : {}),
      }, keyRef.current);
      toast("Regla de socios actualizada");
      onDone();
    } catch (err) {
      keyRef.current = newCaseCommandKey();
      setError(err instanceof Error ? err.message : "Error al guardar");
    } finally { setBusy(false); }
  }

  return (
    <Panel title="Regla de distribución entre socios" note="Configura cómo se reparten las ganancias. El cambio se registra con fecha de inicio.">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-3 p-3">
        {(() => {
          const N = "w-full min-w-0 rounded-md border border-line bg-canvas-raised px-2.5 py-1.5 text-xs text-ink placeholder:text-ink-faint focus:border-brand-600 focus:outline-none focus:ring-1 focus:ring-brand-600 disabled:cursor-not-allowed disabled:opacity-50";
          return (<>
        <div className="flex flex-wrap gap-3">
          <FormField label="Regla" htmlFor="rs-rule">
            <select id="rs-rule" className="h-10 w-full rounded-lg border border-line-strong bg-raised px-3 text-sm text-ink focus:border-accent focus:outline-none" value={ruleName} onChange={(e) => setRuleName(e.target.value)} disabled={busy}>
              {RULE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
            </select>
          </FormField>
          <FormField label="Vigente desde" htmlFor="rs-from">
            <TextInput id="rs-from" type="date" value={validFrom} onChange={setValidFrom} disabled={busy} required />
          </FormField>
        </div>
        <div className="flex flex-wrap gap-3">
          <FormField label="Arriendo mensual (CLP)" htmlFor="rs-arriendo">
            <input id="rs-arriendo" type="number" min="0" step="1" value={arriendo} onChange={(e) => setArriendo(e.target.value)} disabled={busy} placeholder="0" className={N} />
          </FormField>
          <FormField label="Sueldo Tatiana (CLP)" htmlFor="rs-sueldo">
            <input id="rs-sueldo" type="number" min="0" step="1" value={sueldo} onChange={(e) => setSueldo(e.target.value)} disabled={busy} placeholder="0" className={N} />
          </FormField>
          <FormField label="Tasa Sebastián (% / mes)" htmlFor="rs-tasa">
            <input id="rs-tasa" type="number" min="0" step="0.1" value={tasa} onChange={(e) => setTasa(e.target.value)} disabled={busy} placeholder="Ej: 2 (= 2%)" className={N} />
          </FormField>
        </div>
        <div className="flex flex-wrap gap-3">
          <FormField label="Empresa cubre arriendo (%)" htmlFor="rs-arr-pct">
            <input id="rs-arr-pct" type="number" min="0" max="100" step="1" value={arrPct} onChange={(e) => setArrPct(e.target.value)} disabled={busy} placeholder="50" className={N} />
          </FormField>
          <FormField label="Split % (Tatiana → Sebastián)" htmlFor="rs-split">
            <input id="rs-split" type="number" min="0" max="100" step="1" value={splitPct} onChange={(e) => setSplitPct(e.target.value)} disabled={busy} placeholder="50" className={N} />
          </FormField>
          <FormField label="Pedir anticipo desde (CLP neto)" htmlFor="rs-anticipo" hint="El contador avisa cuando una venta de este monto o más se vende sin anticipo.">
            <input id="rs-anticipo" type="number" min="1" step="1" value={anticipo} onChange={(e) => setAnticipo(e.target.value)} disabled={busy} placeholder="1000000" className={N} />
          </FormField>
        </div>
        <FormField label="Notas" htmlFor="rs-notes">
          <TextareaInput id="rs-notes" value={ruleNotes} onChange={setRuleNotes} disabled={busy} rows={2} placeholder="Opcional" />
        </FormField>
          </>);
        })()}
        {error && <p className="text-sm text-bad">{error}</p>}
        <div>
          <Button type="submit" variant="primary" disabled={busy}>{busy ? "Guardando…" : "Guardar regla"}</Button>
        </div>
      </form>
    </Panel>
  );
}
