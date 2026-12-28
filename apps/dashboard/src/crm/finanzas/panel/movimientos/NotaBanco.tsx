/** «Banco contra registros»: the bank balance as read, the cash as recorded, and the difference. The bank is not connected: it is a reading, and may be absent. */
import { Panel } from "../../../ui";
import { Monto } from "../kit/Monto";
import { Fuente } from "../kit/Fuente";
import { BancoBoton, QuitarLectura } from "../banco/BancoSheet";
import type { PanelSnapshot } from "../snapshot/types";
import { fmtDate } from "../../../ui";

export function NotaBanco({ S }: { S: PanelSnapshot }) {
  const R = S.movimientos.resumen;
  const banco = R.saldo_banco_real;
  const caja = S.movimientos.caja;
  const ultima = caja.length ? caja[caja.length - 1].fecha : null;
  const nota = R.saldo_caja_nota;
  const dif = banco ? banco.clp - R.saldo_caja_en_la_base : null;
  const cifra = (rotulo: string, n: number | null, fuente?: string) => (
    <div className="min-w-0">
      <dt className="text-xs text-ink-muted">{rotulo}</dt>
      <dd className="text-[20px] font-bold tabular-nums text-ink">{n === null ? "sin dato" : <Monto clp={n} contar />}</dd>
      {fuente ? <Fuente>{fuente}</Fuente> : null}
    </div>
  );
  return (
    <Panel title="Banco contra registros" bodyClassName="px-3 py-3">
      <dl className="flex flex-wrap gap-x-10 gap-y-3">
        {cifra(banco ? `Caja en el banco al ${fmtDate(banco.fecha)} (pesos)` : "Caja en el banco (pesos)", banco ? banco.clp : null, banco ? `${banco.detalle}. ${banco.fuente}` : "El banco todavía no está conectado: nadie ha anotado su saldo.")}
        {cifra(`Caja según lo anotado${ultima ? ` hasta el ${fmtDate(ultima)}` : ""} (pesos)`, R.saldo_caja_en_la_base, nota)}
        {cifra("Diferencia (banco − lo anotado)", dif)}
      </dl>
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <p className="mr-auto text-xs text-ink-muted">{dif === null ? "Sin el saldo del banco no se puede cuadrar: aquí solo está lo anotado." : dif === 0 ? "El banco y lo anotado cuadran." : "Todavía no cuadra: falta conciliar."}</p>
        <BancoBoton etiqueta={banco ? "Anotar otro saldo" : "Anotar el saldo del banco"} />
        {banco ? <QuitarLectura /> : null}
      </div>
    </Panel>
  );
}
