/**
 * «De quién es la plata»: one card per partner, ONE headline each, the lines under it, and apart what is
 * not added into the headline. Each line opens at most five rows and a link to Ventas or Movimientos.
 * Tatiana: what she has earned on money already collected minus the advance she took. Sebastián: one
 * balance «puso − le volvió»; his half of the profit apart.
 */
import { useId, useState, type CSSProperties, type ReactNode } from "react";
import { Badge } from "../../../ui";
import { EstBadge } from "../kit/EstBadge";
import { Monto, moneyText } from "../kit/Monto";
import { PartnerCard } from "../kit/PartnerCard";
import { Plegable } from "../kit/Plegable";
import type { Dinero, DineroConfirmable, FaltaSocio, PanelSnapshot, Socio, TransferenciaTipo } from "../snapshot/types";
import { PorPagar } from "./PorPagar";
import { IrLink } from "./IrLink";
import { LINES, dia, incompleta, quien, traspasosDe, ventasDeSocio } from "./resumenView";

function Linea({ etiqueta, sub, valor, children }: { etiqueta: string; sub?: ReactNode; valor: ReactNode; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  return (
    <div className="border-t border-line first:border-t-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((v) => !v)}
        className="flex min-h-[34px] w-full items-center gap-3 rounded py-1 text-left text-[13px] hover:text-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"
      >
        <span className="min-w-0 flex-1 text-ink-muted">
          {etiqueta}
          {sub ? <span className="ml-2 inline-block">{sub}</span> : null}
        </span>
        <span className="font-semibold text-ink">{valor}</span>
        <span aria-hidden="true" className={`text-ink-faint transition-transform ${open ? "rotate-90" : ""}`}>▸</span>
      </button>
      <div id={id} hidden={!open} className="pb-3 text-xs">
        {children}
      </div>
    </div>
  );
}

function Mas({ n }: { n: number }) {
  return n > LINES ? <li className="py-1 text-ink-faint">y {n - LINES} más</li> : null;
}

function Pie({ nota, fuente, enlace }: { nota: string; fuente?: string; enlace: ReactNode }) {
  return (
    <div className="mt-2 flex justify-between gap-3 text-ink-faint">
      <span>{nota}{fuente ? ` Fuente: ${fuente}.` : ""}</span>
      <span className="shrink-0">{enlace}</span>
    </div>
  );
}

/** Sales behind a partner figure (`ganado` = collected, `con_el_saldo` = still to come). */
function PorVentas({ S, socio, campo, fuente }: { S: PanelSnapshot; socio: Socio; campo: "ganado" | "con_el_saldo"; fuente: Dinero }) {
  const rows = ventasDeSocio(S, socio, campo);
  return (
    <>
      <ul className="divide-y divide-dashed divide-line">
        {rows.slice(0, LINES).map((v) => (
          <li key={v.caso_id} className="flex items-baseline justify-between gap-3 py-1">
            <span className="min-w-0 break-words text-ink">
              <IrLink tab="ventas" id={v.caso_id}>{quien(v.cliente)}</IrLink>
              {incompleta(v) ? <span className="ml-1"><EstBadge kind="falta">provisoria</EstBadge></span> : null}
            </span>
            <span className="shrink-0 tabular-nums text-ink"><Monto clp={v.por_socio[socio][campo]} estimado={v.por_socio[socio].estimado} base="neto" /></span>
          </li>
        ))}
        <Mas n={rows.length} />
      </ul>
      <Pie nota="Neto." fuente={fuente.fuente} enlace={<IrLink tab="ventas">Ver en Ventas</IrLink>} />
    </>
  );
}

/** Transfers behind a partner figure (adelantos, entregas, devoluciones). */
function PorTraspasos({ S, tipo, fuente }: { S: PanelSnapshot; tipo: TransferenciaTipo; fuente: Dinero }) {
  const rows = traspasosDe(S, tipo);
  return (
    <>
      <ul className="divide-y divide-dashed divide-line">
        {rows.slice(0, LINES).map((x) => (
          <li key={x.id} className="flex items-baseline justify-between gap-3 py-1">
            <span className="min-w-0 break-words text-ink-muted">
              {dia(x.fecha)} · <span title={x.notas ?? undefined}>{(x.notas ?? "").slice(0, 70)}{(x.notas ?? "").length > 70 ? "…" : ""}</span>
              {x.confirmado ? null : <span className="ml-1"><Badge tone="info">por confirmar</Badge></span>}
            </span>
            <span className="shrink-0 tabular-nums text-ink"><Monto clp={x.monto} /></span>
          </li>
        ))}
        <Mas n={rows.length} />
      </ul>
      <Pie
        nota={`Pesos, no llevan IVA${fuente.estimado ? "; los de las entregas en dólares son estimados hasta tener el comprobante de compra de dólares" : ""}.`}
        fuente={fuente.fuente}
        enlace={<IrLink tab="movimientos">Ver en Movimientos</IrLink>}
      />
    </>
  );
}

function PorConfirmar({ d }: { d: DineroConfirmable }) {
  return d.por_confirmar > 0 ? <Badge tone="info">por confirmar <Monto clp={d.por_confirmar} contar /></Badge> : <EstBadge kind="real">todo confirmado</EstBadge>;
}

/** Next to a headline: a sale with no cost line is NOT in it, which sale, and a link that opens it. */
function SinCosto({ falta }: { falta: FaltaSocio | null }) {
  if (!falta) return null;
  return (
    <p role="note" className="mt-1.5 rounded-md border border-warn/30 bg-warn-bg px-2 py-1 text-[12px] text-ink">
      {falta.ventas.length === 1 ? <>No incluye la venta de {quien(falta.ventas[0].cliente)}: falta su costo. <IrLink tab="ventas" id={falta.ventas[0].caso_id}>Abrir esa venta</IrLink></>
        : <>No incluye {falta.ventas.length} ventas: falta su costo. {falta.ventas.slice(0, 3).map((v, i) => <span key={v.caso_id}>{i ? " · " : ""}<IrLink tab="ventas" id={v.caso_id}>{quien(v.cliente)}</IrLink></span>)}{falta.ventas.length > 3 ? ` y ${falta.ventas.length - 3} más` : ""}</>}
    </p>
  );
}

const Aparte = ({ titulo, children }: { titulo: string; children: ReactNode }) => (
  <div className="mt-2 border-t-2 border-dashed border-line-strong pt-1.5">
    <p className="text-[11px] font-semibold uppercase tracking-wide text-ink-faint">{titulo}</p>
    {children}
  </div>
);

/** Jump to the other partner's card: below `lg` the two cards stack and Sebastián's sits under all of Tatiana's lines. */
function irA(id: string) {
  const el = document.getElementById(id);
  if (!el) return;
  el.scrollIntoView({ block: "start" });
  el.focus({ preventScroll: true });
}

/** Tatiana's headline as the API words it: an advance is not a debt, the sign can depend on estimates, and what comes once the rest is collected. */
function TitularTatiana({ T }: { T: PanelSnapshot["socios"]["tatiana"] }) {
  const t = T.titular;
  if (!t) return null;
  return (
    <div className="mt-1.5 space-y-1 text-[12px] text-ink">
      <p>{t.frase}</p>
      <p className="font-semibold">{t.cuando_se_cobre.frase}</p>
      {t.motivo_corto ? <p className="text-ink-muted">≈ porque: {t.motivo_corto}.</p> : null}
      {t.detalle?.length || t.por_que_aproximado.length > 1 ? (
        <Plegable titulo="Cómo se calcula">
          <div className="space-y-1 text-ink-muted">
            {t.detalle?.map((d) => <p key={d}>{d}</p>)}
            {t.por_que_aproximado.length ? <p>Es aproximado porque: {t.por_que_aproximado.join("; ")}.</p> : null}
            <p>Fuente: {t.fuente}.</p>
          </div>
        </Plegable>
      ) : null}
    </div>
  );
}

export function Socios({ S }: { S: PanelSnapshot }) {
  const T = S.socios.tatiana;
  const B = S.socios.sebastian;
  const tFalta = T.queda_hoy.clp >= 0;
  const bFalta = B.puso_menos_le_volvio.clp >= 0;
  const bSinConfirmar = B.capital_puesto.por_confirmar + B.devuelto.por_confirmar;
  const bPendiente = bSinConfirmar > 0;
  const bConf = B.puso_menos_le_volvio_confirmado;
  const bSin = B.puso_menos_le_volvio_sin_confirmar;
  const provisorio = S.ventas.filter(incompleta).reduce((s, v) => s + (v.por_socio.tatiana.ganado ?? 0), 0);
  return (
    <section aria-labelledby="rs-socios" className="grid items-start gap-4 lg:grid-cols-2">
      <h2 id="rs-socios" className="sr-only">De quién es la plata</h2>
      <p className="text-xs text-ink-muted lg:hidden">
        Ir a: <button type="button" className="font-medium text-brand-700 underline" onClick={() => irA("rs-sebastian")}>la tarjeta de Sebastián</button>
      </p>
      <div className="crm-rise" style={{ "--i": 1 } as CSSProperties}>
        <PartnerCard
          socio="tatiana"
          titulo={`Tatiana · ${tFalta ? "le queda por recibir de su mitad ya cobrada" : "su adelanto es mayor que su mitad ya cobrada (un adelanto no es una deuda)"}`}
          cifra={{ clp: Math.abs(T.queda_hoy.clp), estimado: T.queda_hoy.estimado, base: "neto" }}
          fuente={T.queda_hoy.fuente}
        >
          <div className="mt-1.5 flex flex-wrap gap-1">
            {T.queda_hoy.estimado ? <EstBadge kind="estimado" /> : null}
            {T.adelanto_tomado.por_confirmar > 0 ? <Badge tone="info">incluye {moneyText(T.adelanto_tomado.por_confirmar)} de adelantos por confirmar</Badge> : !T.queda_hoy.estimado ? <EstBadge kind="real">todo confirmado</EstBadge> : null}
            {provisorio > 0 ? <EstBadge kind="falta">incluye {moneyText(provisorio, { estimado: true })} provisorios</EstBadge> : null}
          </div>
          <TitularTatiana T={T} />
          <SinCosto falta={T.falta} />
          <div className="mt-1.5">
            <Linea etiqueta="Su mitad ya cobrada (neto)" valor={<Monto clp={T.mitad_cobrada.clp} estimado={T.mitad_cobrada.estimado} base="neto" contar />}>
              <PorVentas S={S} socio="tatiana" campo="ganado" fuente={T.mitad_cobrada} />
            </Linea>
            <Linea etiqueta="Adelanto retirado (se resta)" sub={<PorConfirmar d={T.adelanto_tomado} />} valor={<Monto clp={T.adelanto_tomado.clp} contar />}>
              <PorTraspasos S={S} tipo="retiro" fuente={T.adelanto_tomado} />
            </Linea>
            <Aparte titulo="Aparte: no está sumado arriba">
              <Linea etiqueta="Al cobrar lo que falta (neto)" valor={<Monto clp={T.mitad_por_cobrar.clp} estimado={T.mitad_por_cobrar.estimado} base="neto" contar />}>
                <PorVentas S={S} socio="tatiana" campo="con_el_saldo" fuente={T.mitad_por_cobrar} />
              </Linea>
            </Aparte>
          </div>
        </PartnerCard>
      </div>
      <div id="rs-sebastian" tabIndex={-1} className="crm-rise outline-none" style={{ "--i": 2 } as CSSProperties}>
        <PartnerCard
          socio="sebastian"
          titulo={`Sebastián · ${bFalta ? "falta devolverle de lo que puso (puso − le volvió, pesos sin IVA)" : "ya se le devolvió de más"}`}
          cifra={{ clp: Math.abs(B.puso_menos_le_volvio.clp), estimado: B.puso_menos_le_volvio.estimado }}
          fuente={B.puso_menos_le_volvio.fuente}
        >
          <div className="mt-1.5 flex flex-wrap gap-1">
            {B.puso_menos_le_volvio.estimado ? <EstBadge kind="estimado" /> : null}
            {bPendiente ? <Badge tone="warn">incluye {moneyText(bSinConfirmar)} sin confirmar</Badge> : !B.puso_menos_le_volvio.estimado ? <EstBadge kind="real">todo confirmado</EstBadge> : null}
          </div>
          {bPendiente && bConf && bSin ? (
            <p className="mt-1.5 text-[12px] text-ink">
              Contando solo lo confirmado: <b className="tabular-nums"><Monto clp={bConf.clp} /></b>. Lo que aún no confirma la otra persona: <b className="tabular-nums"><Monto clp={bSin.clp} /></b> (entregas menos devoluciones sin confirmar). Los dos números valen; el primero es el seguro.
            </p>
          ) : null}
          <SinCosto falta={B.falta} />
          <div className="mt-1.5">
            <Linea etiqueta="Puso (entregas)" sub={<PorConfirmar d={B.capital_puesto} />} valor={<Monto clp={B.capital_puesto.clp} estimado={B.capital_puesto.estimado} contar />}>
              <PorTraspasos S={S} tipo="entrega" fuente={B.capital_puesto} />
            </Linea>
            <Linea etiqueta="Le volvió (devoluciones)" sub={<PorConfirmar d={B.devuelto} />} valor={<Monto clp={B.devuelto.clp} estimado={B.devuelto.estimado} contar />}>
              <PorTraspasos S={S} tipo="te_volvio" fuente={B.devuelto} />
            </Linea>
            {B.si_se_cierra_todo ? (
              <Aparte titulo="Si se cierra todo hoy">
                <Linea etiqueta="Se le debería, si hoy se cobrara todo lo pendiente y se pagara todo lo debido" valor={<Monto clp={B.si_se_cierra_todo.clp} estimado={B.si_se_cierra_todo.estimado} contar />}>
                  <p className="text-ink-muted">Lo que puso menos lo que le volvió, más su mitad de lo ya cobrado y de lo que falta cobrar. {B.si_se_cierra_todo.nota ? `${B.si_se_cierra_todo.nota}. ` : ""}Fuente: {B.si_se_cierra_todo.fuente}.</p>
                </Linea>
              </Aparte>
            ) : null}
            <Aparte titulo="Aparte: su mitad de la ganancia">
              <Linea etiqueta="Su mitad ya cobrada (neto)" valor={<Monto clp={B.mitad_cobrada.clp} estimado={B.mitad_cobrada.estimado} base="neto" contar />}>
                <PorVentas S={S} socio="sebastian" campo="ganado" fuente={B.mitad_cobrada} />
              </Linea>
              <Linea etiqueta="Al cobrar lo que falta (neto)" valor={<Monto clp={B.mitad_por_cobrar.clp} estimado={B.mitad_por_cobrar.estimado} base="neto" contar />}>
                <PorVentas S={S} socio="sebastian" campo="con_el_saldo" fuente={B.mitad_por_cobrar} />
              </Linea>
            </Aparte>
          </div>
        </PartnerCard>
      </div>
      <div className="lg:col-span-2"><PorPagar /></div>
    </section>
  );
}
