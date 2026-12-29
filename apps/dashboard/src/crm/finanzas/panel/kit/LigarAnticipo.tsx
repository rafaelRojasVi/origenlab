/** «Ligar el anticipo a la factura N»: the sale's standalone advance becomes the first payment of its invoice (one save, «Deshacer» in the toast). */
import { Button } from "../../../ui";
import { facturasParaLigar } from "../registrar/formulario";
import { usePanel } from "../shell/store";
import type { Venta } from "../snapshot/types";

export function LigarAnticipo({ v, folio }: { v: Venta; folio?: number | null }) {
  const { guardar, guardando } = usePanel();
  const L = facturasParaLigar(v).filter((f) => folio == null || f.folio === folio);
  return (
    <>
      {L.map((f) => (
        <Button key={f.folio} variant="secondary" disabled={guardando} title="Es la misma plata: queda como el primer cobro de la factura, con el día en que llegó; el total cobrado no cambia" onClick={() => void guardar({ k: "anticipo_ligar", casoId: v.caso_id, folio: f.folio })}>
          Ligar el anticipo a la factura {f.folio}
        </Button>
      ))}
    </>
  );
}
