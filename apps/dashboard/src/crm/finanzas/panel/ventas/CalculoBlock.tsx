/** «Cómo se calcula»: sale net, minus every cost line, minus PPM, = net profit, ÷ 2 for each partner. Net (no IVA) throughout. */
import { useState } from "react";
import { Button, ConfirmDialog, FormField, Panel, TextInput, fmtDate } from "../../../ui";
import { amountEcho } from "../../nueva/TransferSheet";
import { EstBadge } from "../kit/EstBadge";
import { Termino } from "../kit/Glosario";
import { Monto, moneyText } from "../kit/Monto";
import { usePanel } from "../shell/store";
import { EnvioBoton } from "../importacion/EnvioAjustes";
import { Aviso, Fila } from "./bits";
import type { Linea, VentaVM } from "./ventasView";

const CONCEPTO: Record<string, string> = { pedido: "Pedido a proveedor", compra: "Factura de compra", factoring: "Financiamiento de factura", producto: "Equipo", din: "Aduana (DIN)", flete: "Flete", est_import: "Flete y aduana (estimado)", importacion_estimada: "Importación" };
const etiqueta = (l: Linea) => `${CONCEPTO[l.concepto] ? `${CONCEPTO[l.concepto]} · ` : ""}${l.proveedor}`;

function LineaCosto({ l, pagado }: { l: Linea; pagado: string | null }) {
  const fuente = l.fuente + (pagado ? ` · pagado el ${fmtDate(pagado)}` : "");
  if (l.neto === null) return <Fila label={`− ${etiqueta(l)}`} fuente={fuente}><Monto clp={null} /> <EstBadge kind="falta">falta este costo</EstBadge></Fila>;
  if (l.neto === 0 && /reemplazad/.test(l.fuente)) return <Fila label={<span className="text-ink-muted">{etiqueta(l)}</span>} fuente="Ya cubierto por su factura de compra"><span className="text-ink-muted">no suma</span></Fila>;
  return <Fila label={`− ${etiqueta(l)}`} fuente={fuente}><Monto clp={l.neto} estimado={l.estimado} base="neto" /> <EstBadge kind={l.estimado ? "estimado" : "real"} /></Fila>;
}

/** «Monto según la OC»: notes what the client's purchase order says (a real save, with «Deshacer»); the sale's own figures come back recalculated by the API. */
function MontoOc({ m }: { m: VentaVM }) {
  const { guardar: guardarAccion, guardando } = usePanel();
  const { v } = m;
  const o = v.monto_oc;
  const [n, setN] = useState(String(o ? o.neto : v.venta.neto));
  const [motivo, setMotivo] = useState("");
  const [quitando, setQuitando] = useState(false);
  const a = amountEcho(n);
  const id = `oc-${v.id}`;
  const guardar = () => {
    if (a.value === null || a.value <= 0) return;
    void guardarAccion({ k: "monto_oc", casoId: v.caso_id, neto: a.value, motivo: motivo.trim() });
  };
  return (
    <div className="border-t border-line py-2 text-[13px]">
      {o ? (
        <p className="mb-1.5">Monto según la OC: <Monto clp={o.neto} base="neto" /> <EstBadge kind="real">anotado</EstBadge>
          <span className="block text-xs text-ink-faint">{o.motivo ? `${o.motivo} · ` : ""}La cotización decía <Monto clp={o.antes} base="neto" />. </span></p>
      ) : null}
      <details>
        <summary className="inline-flex min-h-9 cursor-pointer items-center gap-1.5 rounded-md border border-line-strong px-2.5 font-medium text-accent hover:bg-brand-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-600"><span aria-hidden="true">✎</span>{o ? "Cambiar el monto según la OC" : "Anotar el monto según la OC"}</summary>
        <form className="mt-2 grid gap-2 sm:grid-cols-[1fr_1.4fr_auto] sm:items-end" onSubmit={(e) => { e.preventDefault(); guardar(); }}>
          <FormField label="Neto según la OC (sin IVA)" htmlFor={id} hint={a.echo || "Se usa cuando la OC del cliente dice otro monto que la cotización."} error={a.error}>
            <TextInput id={id} value={n} onChange={setN} />
          </FormField>
          <FormField label="Motivo (opcional)" htmlFor={`${id}-m`}><TextInput id={`${id}-m`} value={motivo} onChange={setMotivo} placeholder="Ej.: la OC trae otro precio" /></FormField>
          <Button type="submit" variant="secondary" disabled={guardando || a.value === null || a.value <= 0}>Guardar</Button>
        </form>
        {o ? <Button variant="quiet" disabled={guardando} onClick={() => setQuitando(true)}>Quitar lo anotado</Button> : null}
        {quitando ? <ConfirmDialog title="Quitar el monto según la OC" lines={[`Se vuelve al monto de la cotización (en vez de ${moneyText(o?.neto ?? 0)} neto).`, "Queda en el Registro con tu motivo. «Deshacer» vuelve a anotarlo."]} requireReason reasonMax={500} confirmLabel="Quitar"
          onCancel={() => setQuitando(false)} onConfirm={(m) => { setQuitando(false); void guardarAccion({ k: "monto_oc", casoId: v.caso_id, neto: null, motivo: m }); }} /> : null}
      </details>
    </div>
  );
}

export function CalculoBlock({ m }: { m: VentaVM }) {
  const { v, inc } = m;
  const c = v.costo, imp = c.importacion_estimada_neto, g = v.ganancia;
  const lineas = v.costo.lineas.filter((l) => l.concepto !== "importacion_estimada" && l.concepto !== "est_import");
  const suma = lineas.reduce((a, l) => a + (l.neto ?? 0), 0);
  const ajuste = !inc && m.eq !== null && m.eq !== suma ? m.eq - suma : 0;
  const chk = m.eq === null ? null : v.venta.neto - m.eq - (imp || 0) - c.ppm_neto;
  const dif = g.neto == null || chk === null ? 0 : g.neto - chk;
  const redondeo = !inc && dif !== 0 && Math.abs(dif) <= 3 ? ` Diferencia de $ ${Math.abs(dif)} por redondeo.` : "";
  return (
    <Panel title="Cómo se calcula" note="neto, sin IVA" bodyClassName="px-3 pb-2">
      <dl>
        <Fila label="Venta neta" fuente={v.venta.fuente}><Monto clp={v.venta.neto} base="neto" /> <EstBadge kind="real" /></Fila>
      </dl>
      <MontoOc m={m} />
      <dl>
        {lineas.map((l, i) => <LineaCosto key={`${l.concepto}-${l.proveedor}-${i}`} l={l} pagado={l.pagado_el} />)}
        {ajuste !== 0 ? (
          <Fila label={`${ajuste > 0 ? "−" : "+"} Ajuste del dólar`} fuente="El reparto usa el costo del equipo con el dólar de la lista; el pedido pagado difiere en pesos"><Monto clp={Math.abs(ajuste)} estimado base="neto" /> <EstBadge kind="estimado" /></Fila>
        ) : null}
        {imp != null ? <Fila label="− Flete y aduana (una estimación por envío)" fuente={`${c.importacion_fuente ?? ""}${c.envio?.estimacion_anotada ? ` · estimación anotada${c.envio.estimacion_anotada.por ? ` por ${c.envio.estimacion_anotada.por}` : ""} el ${fmtDate(c.envio.estimacion_anotada.el)}` : ""}`}><Monto clp={imp} estimado base="neto" /> <EstBadge kind="estimado" /></Fila> : null}
        <Fila label={<>− <Termino id="ppm" /> ({String(c.ppm_tasa * 100).replace(".", ",")} % de la venta neta)</>} fuente="Pago a cuenta del impuesto a la renta: se descuenta antes de repartir"><Monto clp={c.ppm_neto} base="ppm" /></Fila>
        <Fila total label="= Ganancia neta" fuente={`${g.formula}. Fuente: ${g.fuente}.${redondeo}`}>
          <Monto clp={g.neto} estimado={g.estimado || inc} base="neto" contar />
          {inc ? <EstBadge kind="falta">falta un costo</EstBadge> : <EstBadge kind={g.estimado ? "estimado" : "real"} />}
        </Fila>
        {([["tatiana", "Tatiana", m.T], ["sebastian", "Sebastián", m.Sb]] as const).map(([k, nombre, p]) => (
          <Fila key={k} tono={k === "tatiana" ? "t" : "s"} label={`÷ 2 · mitad de ${nombre}`} fuente={<>ya ganado <Monto clp={p.ganado} estimado={p.estimado} base="neto" /> · con el saldo <Monto clp={p.con_el_saldo} estimado={p.estimado} base="neto" /></>}>
            <Monto clp={v.mitad_cada_uno[k]} estimado={p.estimado || inc} base="neto" contar />{inc ? <EstBadge kind="falta">provisoria</EstBadge> : null}
          </Fila>
        ))}
      </dl>
      {c.envio ? (
        <div className="flex flex-wrap items-center gap-2 border-t border-line py-2">
          <span className="mr-auto min-w-[12rem] text-[12px] text-ink-muted">Envío de {c.envio.proveedor}: la estimación y el día valen para todo el envío.</span>
          <EnvioBoton etiqueta="Estimación de flete y aduana del envío" modos={["estimacion"]} pedidos={c.envio.pedidos} titulo="Estimación de flete y aduana del envío" estimacionInicial={c.envio.estimacion_clp} />
          <EnvioBoton etiqueta="Fecha supuesta de pago" modos={["dia"]} pedidos={c.envio.pedidos} titulo="Fecha supuesta de pago" diaInicial={c.envio.fecha_supuesta} variant="quiet" />
        </div>
      ) : null}
      {inc ? <Aviso>{m.why} Con lo conocido se reparte igual, pero cambia cuando llegue ese costo.</Aviso> : null}
    </Panel>
  );
}
