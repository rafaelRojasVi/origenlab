/** «Faltan»: what is missing, grouped by sale, with what each paper blocks. A paper is attached on its own row (Órdenes de compra, Facturas, Otros papeles). */
import type { CSSProperties } from "react";
import { Badge, EmptyState, Panel } from "../../../ui";
import { Fuente } from "../kit/Fuente";
import type { Panel as PanelApi } from "../shell/store";
import { enviosEsperados, FALTA_TAG, faltanGrupos, quéBloquea } from "./papelesView";
import { LinkVenta } from "./Piezas";

export function FaltanView({ S, ir }: Pick<PanelApi, "S" | "ir">) {
  const grupos = faltanGrupos(S), n = grupos.reduce((a, g) => a + g.items.length, 0);
  const envios = S.ventas.reduce((a, v) => a + enviosEsperados(v), 0);
  return (
    <div className="space-y-3">
      <p className="text-[13px] text-ink-muted">
        Papeles y datos que faltan: <b className="text-ink">{n}</b> en <b className="text-ink">{grupos.length}</b> grupos
        {envios ? <> · Además esperamos <b className="text-ink">{envios}</b> envío{envios === 1 ? "" : "s"} (van en el calendario)</> : null}
      </p>
      <p className="text-[12px] text-ink-muted">Cada papel se adjunta en su fila: la OC del cliente en «Órdenes de compra», las facturas en «Facturas de venta» o «Facturas de compra» y los demás en «Otros papeles».</p>
      {grupos.length === 0 ? <EmptyState title="No falta ningún papel">Todo lo que se pidió ya está.</EmptyState> : null}
      {grupos.map((g, k) => {
        const ev = g.venta ? enviosEsperados(g.venta) : 0;
        return (
          <div key={g.key} className="crm-rise" style={{ "--i": Math.min(k, 8) } as CSSProperties}>
          <Panel title={g.titulo} bodyClassName="px-3 pb-2"
            aside={<>{g.venta ? (g.venta.ganancia.estimado ? <Badge tone="neutral">≈ ganancia estimada</Badge> : <Badge tone="good">ganancia real</Badge>) : null}<LinkVenta S={S} caso={g.venta?.caso_id ?? null} ir={ir} texto="Ver la venta" /></>}>
            <p className="py-2 text-[12px] text-ink-muted">{quéBloquea(g)}{ev ? ` Además espera ${ev} envío${ev === 1 ? "" : "s"}.` : ""}</p>
            <ul className="divide-y divide-line">
              {g.items.map((it) => (
                <li key={it.key} className="flex flex-wrap items-start gap-x-3 gap-y-1 py-2.5 text-[13px]">
                  <span className="w-24 shrink-0 pt-px"><Badge tone="neutral" glyph={false}>{FALTA_TAG[it.tipo]}</Badge></span>
                  <div className="min-w-0 flex-1">
                    <p className="text-ink">{it.texto}</p>
                    {it.bloquea ? <p className="text-[12px] text-warn">Bloquea las cifras: mientras falte, quedan en estimado.</p> : null}
                    <Fuente>{it.fuente || "sin dato"}{it.adjunto ? ` · adjunto: ${it.adjunto}` : ""}</Fuente>
                  </div>
                  {it.tipo === "papel" ? (it.adjunto ? <Badge tone="good">adjunto</Badge> : <LinkVenta S={S} caso={g.venta?.caso_id ?? null} ir={ir} texto="Ir a la venta" />) : null}
                </li>
              ))}
            </ul>
          </Panel>
          </div>
        );
      })}
      <p className="text-[11px] text-ink-faint">Lo que falta de plata, envíos y traspasos va en Movimientos y en el calendario.</p>
    </div>
  );
}
