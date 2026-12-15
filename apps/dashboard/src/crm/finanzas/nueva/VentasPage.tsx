/** «Ventas» · Finanzas desde cero: one row per won case, with its OC, what was sold, collected and still to collect, and what is missing. */
import { useEffect, useMemo, useRef, useState } from "react";
import type { CrmSection } from "../../crmRoute";
import { fetchCaseDocumentUrl } from "../../caseDocuments";
import { Badge, ResourceGate, SearchInput, Skeleton } from "../../ui";
import { useResource } from "../../useResource";
import { fetchFinanceOcs, fetchFinanceVentas } from "../financeApi";
import { ChipBar } from "./ChipBar";
import { DocCell } from "./DocCell";
import { DocViewer } from "./DocViewer";
import { FinTable, type Col } from "./FinTable";
import { MetaYCobro } from "./MetaYCobro";
import { NuevaHeader, FIN_ROOT } from "./NuevaHeader";
import { clp } from "./plataCalc";
import { cedidoByCase, cedidoLine } from "./cedidoCalc";
import { fetchVentaInvoices } from "./FacturasVenta";
import { VentaFichaDrawer } from "./VentaFicha";
import { RegistroPanel } from "./RegistroPanel";
import { filterVentas, ventaRows, type VentaChip, type VentaMoney, type VentaRow } from "./ventasCalc";

type Navigate = (section: CrmSection, id?: string | null) => void;
const money = (n: number | null) => (n === null ? <span className="text-ink-faint">sin dato</span> : clp(n));
const sum = (rows: VentaRow[], f: (r: VentaRow) => number | null) => rows.reduce((a, r) => a + (f(r) ?? 0), 0);

function Tile({ label, value, note }: { label: string; value: number; note?: string }) {
  return <div><p className="text-[12px] text-ink-muted">{label}</p><p className="text-[22px] font-bold tabular-nums leading-tight text-ink">{clp(value)}</p><p className="text-[11px] text-ink-faint">{note ?? "con IVA"}</p></div>;
}

function Body({ rows, cedido, cedidoN, navigate, routeId }: { rows: VentaRow[]; cedido: number; cedidoN: number; navigate: Navigate; routeId: string | null }) {
  const [chip, setChip] = useState<VentaChip>("todas");
  const [q, setQ] = useState("");
  const [viewer, setViewer] = useState<{ rowId: string; docId: string } | null>(null);
  const shown = useMemo(() => filterVentas(rows, chip, q), [rows, chip, q]);
  const count = (c: VentaChip) => filterVentas(rows, c, "").length;
  const sinDato = shown.filter((r) => r.cobrado === null).length;
  const sinOc = rows.filter((r) => r.docs.length === 0).length;
  const viewerRow = viewer ? rows.find((r) => r.id === viewer.rowId) ?? null : null;
  const cols: Col<VentaRow>[] = [
    { key: "cliente", label: "Cliente", cell: (r) => <span className="inline-block max-w-[13rem] truncate align-middle font-semibold text-accent-strong" title={r.client}>{r.client}{r.quote ? <span className="ml-1.5 text-[11px] font-normal text-ink-faint">{r.quote}</span> : null}</span>, total: `Total (${shown.length})` },
    { key: "oc", label: "OC", width: "8rem", cell: (r) => (r.oc === null ? <Badge tone="bad">falta</Badge> : (
      <button type="button" aria-label={`Ver la OC de ${r.client}`} title="Ver la OC" onClick={(e) => { e.stopPropagation(); if (r.docs[0]) setViewer({ rowId: r.id, docId: r.docs[0].id }); }} className="rounded-md">
        {r.oc === "sin número" ? <Badge tone="warn">sin número</Badge> : <Badge tone="good">{r.oc}</Badge>}
      </button>)) },
    { key: "vendido", label: "Vendido", align: "right", cell: (r) => money(r.total), total: clp(sum(shown, (r) => r.total)) },
    { key: "cobrado", label: "Cobrado", align: "right", cell: (r) => money(r.cobrado), total: <>{clp(sum(shown, (r) => r.cobrado))}{sinDato ? <span className="ml-1.5 text-[11px] font-normal text-ink-faint">{sinDato} sin dato</span> : null}</> },
    { key: "cobrar", label: "Por cobrar", align: "right", cell: (r) => money(r.porCobrar), total: clp(sum(shown, (r) => r.porCobrar)) },
    { key: "costo", label: "Costo", cell: (r) => (r.costKind === "real" ? <Badge tone="good">real</Badge> : r.costKind === "estimado" ? <Badge tone="warn">estimado</Badge> : r.costKind === "mixto" ? <Badge tone="warn">mixto</Badge> : <Badge tone="bad">falta</Badge>) },
    { key: "ganancia", label: "Ganancia", align: "right", cell: (r) => (r.ganancia === null ? <span className="text-ink-faint">sin dato</span> : <span title={r.costKind === "real" ? "Con costo real" : "Estimada: el costo todavía no es real"}>{r.costKind === "real" ? "" : "≈ "}{clp(r.ganancia)}</span>), total: clp(sum(shown, (r) => r.ganancia)) },
    { key: "falta", label: "Qué falta", cell: (r) => <span className="inline-block max-w-[10rem] truncate align-middle" title={r.falta}>{r.falta || "—"}</span> },
    { key: "doc", label: "Comprobante", cell: (r) => <DocCell docs={r.docs} onOpen={(d) => setViewer({ rowId: r.id, docId: d.id })} /> },
  ];
  return (
    <>
      <div className="mt-4 flex flex-wrap items-center gap-3">
        <h2 className="text-[22px] font-bold tracking-tight text-ink">Ventas</h2>
        <button type="button" aria-pressed={chip === "sinoc"} onClick={() => setChip(chip === "sinoc" ? "todas" : "sinoc")} className={`min-h-8 rounded-full border px-2.5 text-[12px] font-semibold ${sinOc ? "border-bad/40 bg-bad-bg text-bad" : "border-line text-ink-muted"} ${chip === "sinoc" ? "ring-2 ring-brand-600" : ""}`}>{sinOc} sin comprobante</button>
        <span className="flex-1" />
        <SearchInput value={q} onChange={setQ} label="Buscar una venta" placeholder="Buscar…" className="!h-9 sm:!w-64" />
      </div>
      <div className="mt-3"><ChipBar label="Filtrar ventas" value={chip} onChange={setChip} options={[{ id: "todas", label: "Todas", count: count("todas") }, { id: "cobrar", label: "Por cobrar", count: count("cobrar") }, { id: "repartir", label: "Por repartir", count: count("repartir") }, { id: "repartidas", label: "Repartidas", count: count("repartidas") }]} /></div>
      <section aria-label="Totales" className="mt-3 flex flex-wrap items-end gap-x-8 gap-y-2 rounded-lg border border-line bg-canvas-raised px-5 py-3">
        <Tile label="Vendido" value={sum(shown, (r) => r.total)} />
        <Tile label="Cobrado" value={sum(shown, (r) => r.cobrado)} note={sinDato ? `con IVA · ${sinDato} sin dato` : undefined} />
        <Tile label="Por cobrar" value={sum(shown, (r) => r.porCobrar)} />
        {cedidoN > 0 ? <Tile label="Cedido a factoring" value={cedido} note={`falta la liquidación · ${cedidoN} ${cedidoN === 1 ? "factura" : "facturas"} · con IVA`} /> : null}
        <p className="ml-auto max-w-xs text-[12px] text-ink-muted">Montos con IVA. «Cobrado» incluye los anticipos de casos sin factura, por eso es más que el cobrado de Facturas. Haz clic en la fila.</p>
      </section>
      <MetaYCobro />
      <div className="mt-3"><FinTable label="Ventas" cols={cols} rows={shown} rowKey={(r) => r.id} onOpen={(r) => navigate("fin-casos", r.id)} maxHeight="calc(100vh - 26rem)" empty="No hay ventas con ese filtro." /></div>
      {routeId ? <VentaFichaDrawer id={routeId} navigate={navigate} onClose={() => navigate("fin-casos")} /> : null}
      {viewerRow ? <DocViewer title={viewerRow.client} docs={viewerRow.docs} docId={viewer!.docId} getUrl={(id) => fetchCaseDocumentUrl(viewerRow.id, id)} onSelect={(docId) => setViewer({ rowId: viewerRow.id, docId })} onClose={() => setViewer(null)} /> : null}
    </>
  );
}

export function VentasPage({ navigate, id = null }: { navigate: Navigate; id?: string | null }) {
  const [ocs, reloadOcs] = useResource(fetchFinanceOcs);
  const [ventas, reloadVentas] = useResource(fetchFinanceVentas);
  const [all, setAll] = useState(false);
  const [fac, reloadFac] = useResource(fetchVentaInvoices);
  // the sale's sheet writes (OC, amounts, payments) over this list: read it again when the sheet closes
  const wasOpen = useRef(id);
  useEffect(() => { if (wasOpen.current && !id) { reloadOcs(); reloadVentas(); reloadFac(); } wasOpen.current = id; }, [id, reloadOcs, reloadVentas, reloadFac]);
  const cedidas = fac.kind === "ready" ? cedidoByCase(fac.data.rows) : new Map();
  const money_: VentaMoney[] = ventas.kind === "ready" ? ventas.data.items.map((v) => ({ case_id: v.case_id, cobrado: v.cobrado, por_cobrar: v.por_cobrar })) : [];
  return (
    <div className={FIN_ROOT}>
      <NuevaHeader active="ventas" navigate={navigate} onRegistro={() => setAll(true)} />
      {all ? <RegistroPanel onClose={() => setAll(false)} /> : null}
      <ResourceGate state={ocs} reload={reloadOcs} skeleton={<div className="mt-6"><Skeleton rows={8} /></div>} errorTitle="No se pudieron cargar las ventas">
        {(d) => <Body rows={ventaRows(d.items, money_).map((r) => (cedidas.has(r.id) ? { ...r, falta: `Registrar la liquidación del factoring (factura ${cedidas.get(r.id)!.map((x: { folio: number }) => x.folio).join(", ")})` } : r))} cedido={cedidoLine([...cedidas.values()].flat(), d.totals?.cedido_sin_liquidar).total} cedidoN={cedidoLine([...cedidas.values()].flat(), d.totals?.cedido_sin_liquidar).n} navigate={navigate} routeId={id} />}
      </ResourceGate>
    </div>
  );
}
