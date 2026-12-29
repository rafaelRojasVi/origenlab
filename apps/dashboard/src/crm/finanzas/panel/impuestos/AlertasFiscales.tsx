/** «Alertas de impuestos»: what a contadora would flag and a person would not see (a convenio about to lapse, the April renta, the 31-12 cut-off). Detail folded closed. */
import { Badge, Panel } from "../../../ui";
import { Fuente } from "../kit/Fuente";
import { moneyText } from "../kit/Monto";
import { Plegable } from "../kit/Plegable";
import type { PanelSnapshot } from "../snapshot/types";

export function AlertasFiscales({ S }: { S: PanelSnapshot }) {
  const A = S.impuestos.alertas_fiscales ?? [];
  if (!A.length) return null;
  return (
    <Panel title="Alertas de impuestos" note="lo que conviene mirar antes de que pase" bodyClassName="divide-y divide-line px-3">
      {A.map((a) => (
        <section key={a.id} aria-label={a.titulo} className="space-y-1 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <h3 className="text-[13px] font-semibold text-ink">{a.titulo}</h3>
            <Badge tone={a.nivel === "bad" ? "bad" : "warn"}>{a.tipo === "cierre_de_ano" ? "antes del 31-12" : a.tipo === "renta" ? "abril" : "convenio"}</Badge>
            {a.monto ? <b className="ml-auto text-[13px] tabular-nums text-ink">{moneyText(a.monto, { estimado: a.estimado })}{a.base === "neto" ? " neto" : ""}</b> : null}
          </div>
          <p className="text-[13px] text-ink">{a.texto}</p>
          {a.detalle.length ? (
            <Plegable titulo="De dónde sale y qué no está verificado">
              <ul className="list-disc space-y-0.5 pl-5 text-[12px] text-ink-muted">{a.detalle.map((d) => <li key={d}>{d}</li>)}</ul>
              <Fuente>{a.fuente}</Fuente>
            </Plegable>
          ) : <Fuente>{a.fuente}</Fuente>}
        </section>
      ))}
    </Panel>
  );
}
