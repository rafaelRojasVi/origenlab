/**
 * «Faltan»: what is missing, grouped by sale. Each sale is one folded block with its count (the first two start open): a missing client OC,
 * supplier order, purchase invoice or sale invoice, and whatever else the sale's own list says. A paper is attached on its own row
 * (Órdenes de compra, Facturas, Otros papeles); here a missing one is said once and links to the sale.
 */
import { useId, useState, type CSSProperties } from "react";
import { EmptyState } from "../../../ui";
import { Badge } from "../kit/Etiqueta";
import { Fuente } from "../kit/Fuente";
import type { Panel as PanelApi } from "../shell/store";
import { enviosEsperados, FALTA_TAG, faltanGrupos, quéBloquea, type FaltaGrupo } from "./papelesView";
import { LinkVenta } from "./Piezas";

const ABIERTOS_AL_INICIO = 2;

function Grupo({ g, k, S, ir }: { g: FaltaGrupo } & { k: number } & Pick<PanelApi, "S" | "ir">) {
  const [abierto, setAbierto] = useState(k < ABIERTOS_AL_INICIO);
  const id = useId();
  const ev = g.venta ? enviosEsperados(g.venta) : 0;
  const fuentes = [...new Set(g.items.map((it) => it.fuente || "sin dato"))].join(" · ");
  return (
    <section aria-label={g.titulo} className="crm-rise rounded-lg border border-line bg-canvas-raised" style={{ "--i": Math.min(k, 8) } as CSSProperties}>
      <h3>
        <button type="button" aria-expanded={abierto} aria-controls={id} onClick={() => setAbierto((v) => !v)}
          className="flex min-h-11 w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-lg px-3 py-2 text-left text-[14px] font-semibold text-ink hover:bg-canvas-sunken focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600">
          <span aria-hidden="true" className={`inline-block text-xs text-ink-muted transition-transform ${abierto ? "rotate-90" : ""}`}>▸</span>
          <span className="min-w-0 flex-1 whitespace-normal">{g.titulo}</span>
          <span className="text-xs font-normal text-ink-muted">{g.items.length} {g.items.length === 1 ? "cosa" : "cosas"}</span>
        </button>
      </h3>
      <div id={id} hidden={!abierto} className="px-3 pb-2">
        <p className="pb-1 text-xs text-ink-muted">{quéBloquea(g)}{ev ? ` Además espera ${ev} envío${ev === 1 ? "" : "s"}.` : ""}</p>
        <ul className="divide-y divide-line">
          {g.items.map((it) => (
            <li key={it.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2 text-[13px]">
              <span className="w-24 shrink-0 pt-px"><Badge tone="neutral" glyph={false}>{FALTA_TAG[it.tipo]}</Badge></span>
              <div className="min-w-0 flex-1">
                <p className="text-ink">{it.texto}</p>
                {it.bloquea ? <p className="text-xs text-warn">Bloquea las cifras: mientras falte, quedan en estimado.</p> : null}
              </div>
              {it.tipo === "papel" && it.adjunto ? <Badge tone="good">adjunto</Badge> : null}
            </li>
          ))}
        </ul>
        <div className="mt-1 flex flex-wrap items-center gap-x-4 gap-y-1">
          {g.venta ? (g.venta.ganancia.estimado ? <Badge tone="neutral">≈ ganancia estimada</Badge> : <Badge tone="good">ganancia real</Badge>) : null}
          <LinkVenta S={S} caso={g.venta?.caso_id ?? null} ir={ir} texto="Ver la venta" />
          <Fuente>{fuentes}</Fuente>
        </div>
      </div>
    </section>
  );
}

export function FaltanView({ S, ir }: Pick<PanelApi, "S" | "ir">) {
  const grupos = faltanGrupos(S), n = grupos.reduce((a, g) => a + g.items.length, 0);
  const envios = S.ventas.reduce((a, v) => a + enviosEsperados(v), 0);
  return (
    <div className="space-y-2">
      <p className="text-[13px] text-ink-muted">
        Papeles y datos que faltan: <b className="text-ink">{n}</b> en <b className="text-ink">{grupos.length}</b> {grupos.length === 1 ? "venta" : "ventas"}
        {envios ? <> · Además esperamos <b className="text-ink">{envios}</b> envío{envios === 1 ? "" : "s"} (van en el calendario)</> : null}
      </p>
      <p className="text-xs text-ink-muted">Cada papel se adjunta en su fila: la OC del cliente en «Órdenes de compra», las facturas en «Facturas de venta» o «Facturas de compra» y los demás en «Otros papeles».</p>
      {grupos.length === 0 ? <EmptyState title="No falta ningún papel">Todo lo que se pidió ya está.</EmptyState> : null}
      {grupos.map((g, k) => <Grupo key={g.key} g={g} k={k} S={S} ir={ir} />)}
      <p className="text-xs text-ink-faint">Lo que falta de plata, envíos y movimientos entre socios va en Movimientos y en el calendario.</p>
    </div>
  );
}
