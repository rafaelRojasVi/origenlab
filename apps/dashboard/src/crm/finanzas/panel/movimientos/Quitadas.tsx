/** «Mostrar quitadas» of the partner rows: each removed entrega, devolución or adelanto with who removed it, when and why, and «Restaurar» (its «Deshacer» removes it again). */
import { fmtDate, fmtDateTime, Button } from "../../../ui";
import { Monto, moneyText } from "../kit/Monto";
import { usePanel } from "../shell/store";
import type { MovimientoSocio } from "../snapshot/types";

export function Quitadas({ filas }: { filas: MovimientoSocio[] }) {
  const { guardar, guardando } = usePanel();
  if (!filas.length) return <p className="rounded-lg border border-dashed border-line-strong p-3 text-[13px] text-ink-muted">No hay entregas, devoluciones ni adelantos quitados.</p>;
  return (
    <section aria-label="Movimientos entre socios quitados" className="rounded-lg border border-line bg-canvas-raised">
      <h3 className="border-b border-line px-3 py-2 text-[13px] font-semibold text-ink">Quitadas ({filas.length}): no cuentan en ninguna cifra</h3>
      <ul className="divide-y divide-line">
        {filas.map((t) => (
          <li key={t.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-3 py-2 text-[13px]">
            <span className="min-w-0 flex-1">
              <b className="font-semibold text-ink">{t.tipo_texto}</b> · <Monto clp={t.monto} /> · {fmtDate(t.fecha)}
              <span className="block text-[12px] text-ink-muted">{t.quitada_por ? `Quitada por ${t.quitada_por.by} el ${fmtDateTime(t.quitada_por.at)}. Motivo: ${t.quitada_por.reason || "sin motivo anotado"}` : "Quitada: el API no dice quién ni por qué."}</span>
            </span>
            <Button variant="secondary" disabled={guardando} aria-label={`Restaurar ${t.tipo_texto} de ${moneyText(t.monto)} del ${fmtDate(t.fecha)}`} onClick={() => void guardar({ k: "traspaso_restaurar", id: t.id })}>Restaurar</Button>
          </li>
        ))}
      </ul>
    </section>
  );
}
