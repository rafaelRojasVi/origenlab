/**
 * The «Ventas» tab of «Finanzas (nuevo)»: every sale lives here, once. Two groups (open, including financed sales whose client has not yet
 * paid the financing company; finished), a filter box, an order control, group totals, and a CSV download. A sale opens in a drawer with its
 * own address (`#/finanzas-nuevo/ventas/<caso_id>`); the pre-December financed invoices close the page.
 */
import { MetaYCobro } from "../../nueva/MetaYCobro";
import { useMemo, useState } from "react";
import { crmHash } from "../../../crmRoute";
import { rutaAlCerrarVenta } from "../kit/volver";
import { Button, EmptyState, SearchInput, SelectInput, toast } from "../../../ui";
import { useWidth } from "../../useWidth";
import { Fuente } from "../kit/Fuente";
import { Termino } from "../kit/Glosario";
import { Plegable } from "../kit/Plegable";
import { Monto } from "../kit/Monto";
import { FinShell } from "../shell/FinShell";
import type { Panel } from "../shell/store";
import { FinanciamientosBlock } from "./FinanciamientosBlock";
import { VentaDetail } from "./VentaDetail";
import { Anteriores } from "./Anteriores";
import { VentasTable, type Tier } from "./VentasTable";
import { GRUPO_TEXTO, ORDEN_TEXTO, agrupar, csvDe, delReparto, filtrar, ordenar, totales, vistaDe, vistasDe, type Orden } from "./ventasView";

/** Container widths (px) under which a column folds into the next one. Measured: the calendar column takes 20 rem of the page. */
const PLEGAR_GANADO = 960;
const PLEGAR_COBRADO = 780;

function descargar(texto: string, hoy: string, n: number) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(new Blob([texto], { type: "text/csv;charset=utf-8" }));
  a.download = `ventas-finanzas-${hoy}.csv`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  toast(`Descargado ${a.download} (${n} ventas; montos netos en pesos; se abre en Excel)`);
}

function VentasBody({ panel, id }: { panel: Panel; id: string | null }) {
  const { S } = panel;
  const [q, setQ] = useState("");
  const [orden, setOrden] = useState<Orden>("");
  const [dir, setDir] = useState<1 | -1>(-1);
  const [ref, ancho] = useWidth<HTMLDivElement>(1200);
  const hoy = S.calendario.hoy;
  const todas = useMemo(() => vistasDe(S), [S]);
  const grupos = useMemo(() => agrupar(ordenar(filtrar(todas, q), orden, dir)), [todas, q, orden, dir]);
  const tier: Tier = ancho >= PLEGAR_GANADO ? 1 : ancho >= PLEGAR_COBRADO ? 2 : 3;
  const anteriores = useMemo(() => (S.anteriores?.ventas ?? []).map((v) => vistaDe(S, v)), [S]);
  const abierta = id ? todas.find((m) => m.v.caso_id === id) ?? anteriores.find((m) => m.v.caso_id === id) ?? null : null;
  // Closing a sale goes back to the screen it was opened from (Resumen stays Resumen); a link or a reload lands on the list.
  const irA = (caso: string | null) => { window.location.hash = caso ? crmHash("fn-ventas", caso) : rutaAlCerrarVenta(crmHash("fn-ventas")); };
  const del8 = delReparto(grupos.find((g) => g.grupo === "abierta")?.ms ?? []);
  const t8 = totales(del8);

  return (
    <div ref={ref}>
      <div className="flex flex-wrap items-end gap-3">
        <div className="min-w-0 flex-1 basis-72">
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Ventas</h2>
          <p className="mt-0.5 max-w-[70ch] text-xs text-ink-muted">Cada venta vive aquí, una sola vez. Abre una fila para ver su cálculo, sus cobros y lo que falta.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <SearchInput label="Buscar una venta" placeholder="Buscar cliente, razón social o cotización" value={q} onChange={setQ} />
          <SelectInput ariaLabel="Ordenar las ventas por" value={orden} onChange={(v) => setOrden(v as Orden)} options={ORDEN_TEXTO} className="!w-44" />
          <Button variant="secondary" aria-label={dir === 1 ? "Orden: de menor a mayor" : "Orden: de mayor a menor"} disabled={!orden} onClick={() => setDir((d) => (d === 1 ? -1 : 1))}>{dir === 1 ? "↑ Menor primero" : "↓ Mayor primero"}</Button>
          <Button variant="secondary" onClick={() => descargar(csvDe(grupos), hoy, grupos.reduce((a, g) => a + g.ms.length, 0))}>Descargar esta tabla (CSV)</Button>
        </div>
      </div>
      <Plegable className="mt-3" titulo="Cómo leer esta tabla">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-muted">
          <li>Tatiana y Sebastián reciben lo mismo (50/50).</li>
          <li><b className="font-semibold text-ink">Ya ganado</b>: la parte de cada uno sobre lo ya cobrado.</li>
          <li><b className="font-semibold text-ink">Con el saldo</b>: lo que se suma cuando el cliente pague lo que debe.</li>
          <li><b className="font-semibold text-ink">Financiada</b>: la financiera adelantó la plata (<Termino id="factoring">financiamiento de factura, factoring</Termino>) y el cliente le paga a ella.</li>
          <li>Los montos van <Termino id="neto" />, salvo «Cobrado», que va <Termino id="con_iva" />.</li>
          <li><Termino id="aprox" /> es un estimado: al lado dice por qué.</li>
          <li>Un <Termino id="anticipo" /> lo paga un cliente antes de la factura; un <Termino id="adelanto" /> lo saca un socio.</li>
        </ul>
      </Plegable>
      {S.financiamientos.totales.sin_liquidar.n > 0 ? (
        <p role="status" data-testid="cedido-sin-liquidar" className="mt-2 rounded-lg border border-warn/30 bg-warn-bg px-3 py-2 text-xs text-ink">
          Cedido sin liquidar (<Termino id="cesion" />): <b><Monto clp={S.financiamientos.totales.sin_liquidar.total_con_iva} base="con_iva" /></b> en {S.financiamientos.totales.sin_liquidar.n} {S.financiamientos.totales.sin_liquidar.n === 1 ? "factura" : "facturas"}. La <Termino id="financiera" /> aún no deposita: no es plata cobrada hasta registrar la liquidación.
        </p>
      ) : null}
      {id && !abierta ? <p role="status" className="mt-3 rounded-lg border border-line bg-canvas-sunken px-3 py-2 text-xs text-ink-muted">Esa venta no está en la lista: solo aparecen las ventas ganadas.</p> : null}
      <div className="mt-4 space-y-6">
        {grupos.length === 0 ? <EmptyState title={q ? `Ninguna venta coincide con «${q}»` : "Todavía no hay ventas"}>{q ? "Prueba con el nombre del cliente, el de la factura o el número de cotización." : "Las ventas ganadas aparecen aquí."}</EmptyState> : null}
        {grupos.map((g) => {
          const nfin = g.ms.filter((m) => m.fin.length && m.v.grupo !== "abierta").length;
          return (
            <section key={g.grupo} aria-label={GRUPO_TEXTO[g.grupo]}>
              <h3 className="mb-2 flex flex-wrap items-baseline gap-x-2 text-[15px] font-bold text-ink">
                {GRUPO_TEXTO[g.grupo]}
                <span className="text-xs font-normal text-ink-muted">{g.ms.length} {g.ms.length === 1 ? "venta" : "ventas"}{nfin ? ` · incluye ${nfin} ${nfin === 1 ? "financiada" : "financiadas"}: el cliente aún no paga a la financiera` : ""}</span>
              </h3>
              <VentasTable ms={g.ms} etiqueta={GRUPO_TEXTO[g.grupo].split(" (")[0]} tier={tier} hoy={hoy} onOpen={(m) => irA(m.v.caso_id)} />
              {g.grupo === "abierta" && del8.length > 0 && del8.length < g.ms.length ? (
                <p className="mt-1.5 text-xs text-ink-muted" data-testid="del-reparto">
                  De ellas, las {del8.length} del reparto: ya ganado de cada uno <b className="font-semibold text-ink"><Monto clp={t8.ganado} estimado={t8.estimado} /></b> + <Monto clp={t8.saldo} estimado={t8.estimado} /> con el saldo (neto).
                </p>
              ) : null}
            </section>
          );
        })}
      </div>
      <Anteriores ms={filtrar(anteriores, q)} total={anteriores.length} nota={S.anteriores?.nota ?? null} tier={tier} hoy={hoy} onOpen={(m) => irA(m.v.caso_id)} />
      <FinanciamientosBlock />
      <div className="mt-4"><Fuente>Cada venta sale de lo anotado en el sistema y de las facturas leídas del SII. Flete y aduana: una estimación por envío, repartida por valor en dólares.</Fuente></div>
      <MetaYCobro />
      {abierta ? <VentaDetail m={abierta} onClose={() => irA(null)} /> : null}
    </div>
  );
}

export function VentasTab({ id }: { id?: string | null }) {
  return <FinShell active="ventas">{(panel) => <VentasBody panel={panel} id={id ?? null} />}</FinShell>;
}
