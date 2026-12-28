/**
 * «Movimientos»: «Plata que entró y salió». One finance table of every cash row and partner row, newest first, with the
 * bank-versus-records note, chips with counts, search, month totals, «Registrando como» (who may press «Confirmar»),
 * «Confirmar todas (N)», editing of date and amount in the cell, «Adjuntar», «Quitar» and the downloads. Each button is an
 * `Accion` saved with `guardar` (partner transfers only: the other rows have no command to change them from here, and say so).
 */
import { useMemo, useState } from "react";
import { operatorApiUrl } from "../../../../api/operatorClient";
import { buttonClass, Button, ConfirmDialog, fmtDate, SearchInput, toast } from "../../../ui";
import { MostrarQuitadas } from "../kit/MostrarQuitadas";
import { ChipBar } from "../../nueva/ChipBar";
import { RegistroCompleto } from "../kit/Historial";
import { Termino } from "../kit/Glosario";
import { Plegable } from "../kit/Plegable";
import { moneyText } from "../kit/Monto";
import { Mes } from "./Mes";
import { FinShell } from "../shell/FinShell";
import { usePanel } from "../shell/store";
import { useYo } from "../shell/yo";
import { ComprasYGastos } from "./ComprasYGastos";
import { NotaBanco } from "./NotaBanco";
import { Quitadas } from "./Quitadas";
import { SepararHoja } from "./SepararHoja";
import { TablaMovimientos, type Acciones } from "./TablaMovimientos";
import { CHIPS, conteos, csvDe, filas, idsPorConfirmar, pendientesDe, porMes, unidades, type ChipId, type Unidad } from "./movimientosModelo";

function Contenido() {
  const { S, guardar } = usePanel();
  const yo = useYo();
  const [chip, setChip] = useState<ChipId | "compras">("todo");
  const [q, setQ] = useState("");
  const [confirmando, setConfirmando] = useState(false);
  const [quitando, setQuitando] = useState<Unidad | null>(null);
  const [separando, setSeparando] = useState<Unidad | null>(null);
  const [corrigiendo, setCorrigiendo] = useState<{ id: string; fecha?: string; monto?: number } | null>(null);
  const [verQuitadas, setVerQuitadas] = useState(false);
  const [abiertas, setAbiertas] = useState<ReadonlySet<string>>(new Set());
  const todas = useMemo(() => unidades(S), [S]);
  const cuentas = useMemo(() => conteos(todas, S, q), [todas, S, q]);
  const compras = chip === "compras";
  const rows = useMemo(() => filas(todas, S, compras ? "todo" : chip, q), [todas, S, chip, compras, q]);
  const meses = useMemo(() => porMes(rows), [rows]);
  // The newest month starts open; a search or a filter opens every month that has a match; a click always wins.
  const [manual, setManual] = useState<Record<string, boolean>>({});
  const filtrando = q.trim() !== "" || chip !== "todo";
  const abierto = (mes: string, i: number) => manual[mes] ?? (i === 0 || filtrando);
  const mias = pendientesDe(S, yo);
  const filasQuitadas = S.movimientos.socios.filter((r) => r.estado === "quitada");
  const quitadas = filasQuitadas.length;

  const id = (u: Unidad) => (u.socioRow as NonNullable<Unidad["socioRow"]>).id;
  // A confirmed transfer loses its confirmation when it is corrected, and «Deshacer» cannot give it back: the person is told before, not after.
  const corregir = (u: Unidad, cambio: { fecha?: string; monto?: number }) => {
    if (u.socioRow?.estado === "confirmada") setCorrigiendo({ id: id(u), ...cambio });
    else void guardar({ k: "editar_traspaso", id: id(u), ...cambio });
  };
  const acc: Acciones = {
    fecha: (u, iso) => { if (iso > S.meta.fecha_datos) toast("La fecha no puede ser futura", "warn"); else corregir(u, { fecha: iso }); },
    monto: (u, n) => { if (!(n > 0)) toast("Escribe un monto distinto de cero", "warn"); else corregir(u, { monto: n }); },
    confirmar: (u) => void guardar({ k: "confirmar", ids: [id(u)] }, { optimista: (X) => ({ ...X, movimientos: { ...X.movimientos, socios: X.movimientos.socios.map((r) => (r.id === id(u) ? { ...r, estado: "confirmada", confirmado: true } : r)) } }) }),
    // Every «Quitar» asks why: the API stores the reason (a payment sent to a supplier, or an entrega that is split, also empties its split first).
    quitar: (u) => setQuitando(u),
    separar: (u) => setSeparando(u),
  };
  const descargar = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([csvDe(rows as Unidad[], S)], { type: "text/csv;charset=utf-8" }));
    a.download = `movimientos-finanzas-${S.meta.fecha_datos}.csv`;
    document.body.appendChild(a); a.click(); a.remove();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    toast(`Descargado ${a.download} (${rows.length} movimientos; se abre en Excel)`);
  };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-[20rem] flex-1 basis-[24rem]">
          <h2 className="text-[22px] font-bold tracking-tight text-ink">Plata que entró y salió</h2>
          <p className="mt-1 max-w-[60ch] text-[13px] text-ink-muted">Todo lo que pasó por la cuenta de la empresa y lo que los socios pusieron o sacaron: entregas, devoluciones y <Termino id="adelanto">adelantos</Termino>. Cada cosa una vez, por mes.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <RegistroCompleto />
          <Button variant="secondary" onClick={descargar}>Descargar esta tabla (CSV)</Button>
          <a className={buttonClass("secondary")} href={operatorApiUrl("/v2/workspace/finance/export.xlsx")} download>Descargar el libro (Excel)</a>
        </div>
      </div>
      <NotaBanco S={S} />
      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
        <SearchInput label="Buscar movimientos" placeholder="Buscar cliente, monto, fecha…" value={q} onChange={setQ} className="sm:w-72" />
        <span aria-live="polite" className="text-xs text-ink-muted">{rows.length} de {todas.length} movimientos{quitadas ? ` · ${quitadas} ${quitadas === 1 ? "quitado" : "quitados"} (no se muestra ni cuenta)` : ""}</span>
        <span className="flex-1" />
        {/* One «Mostrar quitadas» per view: the partners' rows, or the purchases and expenses. */}
        {compras ? <MostrarQuitadas /> : <Button variant="secondary" aria-pressed={verQuitadas} onClick={() => setVerQuitadas((v) => !v)}>{verQuitadas ? "Ocultar quitadas" : `Mostrar quitadas (${quitadas})`}</Button>}
        <span className="text-xs text-ink-muted">Registrando como: <b className="font-semibold text-ink">{yo.nombre}</b></span>
        <Button variant="secondary" disabled={!mias} title={mias ? "Confirma todo lo que tú no anotaste" : "No hay nada pendiente que puedas confirmar"}
          onClick={() => setConfirmando(true)}>Confirmar todas ({mias})</Button>
      </div>
      <ChipBar label="Filtros" value={chip} onChange={setChip} options={[...CHIPS.map((c) => ({ id: c.id as ChipId | "compras", label: c.label, count: cuentas[c.id] })), { id: "compras", label: "Compras y gastos", count: S.salidas.rows.length }]} />
      {compras ? <ComprasYGastos rows={S.salidas.rows} q={q} /> : null}
      {verQuitadas ? <Quitadas filas={filasQuitadas} /> : null}
      {!compras ? (
        meses.length ? (
          <div className="space-y-2" aria-label="Movimientos por mes">
            {meses.map((m, i) => (
              <Mes key={m.mes} m={m} sinTope={filtrando} abierto={abierto(m.mes, i)} alternar={() => setManual((x) => ({ ...x, [m.mes]: !abierto(m.mes, i) }))} acc={acc} abiertas={abiertas}
                alternarFila={(k) => setAbiertas((s) => { const n = new Set(s); if (n.has(k)) n.delete(k); else n.add(k); return n; })} />
            ))}
          </div>
        ) : <TablaMovimientos rows={[]} acc={acc} abiertas={abiertas} alternar={() => undefined} />
      ) : null}
      <Plegable titulo="De dónde sale cada monto">
        <ul className="list-disc space-y-0.5 pl-5 text-xs text-ink-faint">
          <li>La caja y los movimientos entre socios, más lo anotado aquí.</li>
          <li>Los cobros y los pagos a proveedor van <Termino id="con_iva" />. Las entregas, devoluciones y adelantos son plata entre socios, sin IVA.</li>
          <li>Un gasto sin factura es el monto pagado, sin IVA aparte.</li>
          <li>El <Termino id="factoring">financiamiento de factura (factoring)</Termino> muestra lo que depositó la financiera, ya sin su descuento.</li>
          <li>Haz clic en una fecha o en un monto para cambiarlo. Enter guarda y Escape cancela.</li>
        </ul>
      </Plegable>
      {confirmando ? <ConfirmDialog title={`Confirmar ${mias} ${mias === 1 ? "movimiento" : "movimientos"} entre socios`} lines={["Confirmas que la plata llegó (o salió) como dice cada fila. No se puede deshacer desde aquí: para corregir un monto se edita la fila, y vuelve a quedar por confirmar."]} confirmLabel={`Confirmar ${mias}`}
        onCancel={() => setConfirmando(false)} onConfirm={() => { setConfirmando(false); void guardar({ k: "confirmar", ids: idsPorConfirmar(S, yo) }); }} /> : null}
      {quitando ? <ConfirmDialog title={quitando.socioRow?.pagado_a === "proveedor" ? "Quitar este pago a proveedor" : `Quitar ${quitando.label.toLowerCase()}`} lines={[`${quitando.label} · ${moneyText(quitando.monto)} · ${fmtDate(quitando.fecha)}`, quitando.socioRow?.pagado_a === "proveedor" ? "Primero se vacía a qué pedido o gasto se separó, luego se quita el pago y sus pedidos vuelven a «sin pagar». Queda en el Registro con tu motivo. «Deshacer» lo devuelve todo." : quitando.socioRow && quitando.socioRow.asignado > 0 ? "Primero se vacía a qué se separó, luego se quita. Queda en el Registro con tu motivo. «Deshacer» lo devuelve todo." : "Queda en el Registro con quién la quitó y por qué. «Deshacer» la devuelve."]} requireReason reasonMax={500} confirmLabel={quitando.socioRow?.pagado_a === "proveedor" ? "Quitar este pago" : "Quitar"}
        onCancel={() => setQuitando(null)} onConfirm={(motivo) => { const u = quitando; setQuitando(null); const r = u.socioRow; void guardar(r && (r.pagado_a === "proveedor" || r.asignado > 0) ? { k: "pago_directo_quitar", id: id(u), motivo } : { k: "quitar_traspaso", id: id(u), motivo }); }} /> : null}
      {corrigiendo ? <ConfirmDialog title="Corregir un movimiento ya confirmado" lines={["La otra persona ya lo confirmó. Al corregirlo vuelve a quedar por confirmar, y «Deshacer» devuelve el día o el monto pero no la confirmación: tendrá que confirmarlo otra vez."]} confirmLabel="Corregir de todos modos"
        onCancel={() => setCorrigiendo(null)} onConfirm={() => { const c = corrigiendo; setCorrigiendo(null); void guardar({ k: "editar_traspaso", ...c }); }} /> : null}
      {separando?.socioRow ? <SepararHoja fila={separando.socioRow} onClose={() => setSeparando(null)} /> : null}
    </div>
  );
}

export function MovimientosTab() {
  return <FinShell active="movimientos">{() => <Contenido />}</FinShell>;
}
