/**
 * «Importaciones» of Papeles: the current tool (one card per shipment: its DIN, freight and agent documents against the estimate, the split among
 * sales in %, and gasto ↔ mercadería), mounted as it is. Its two saves go through the store, so the panel reloads and each has its «Deshacer».
 * The tool reads its own list, so it is read again each time the panel is.
 */
import { useEffect, useMemo, useRef, useState } from "react";
import { ImportacionesSection, type ImportacionesStore } from "../../FinanzasImportaciones";
import type { Panel } from "../shell/store";

export function ImportacionesView({ S, guardar }: Pick<Panel, "S" | "guardar">) {
  const [n, setN] = useState(0);
  const primera = useRef(true);
  useEffect(() => { if (primera.current) { primera.current = false; return; } setN((x) => x + 1); }, [S]);
  const store = useMemo<ImportacionesStore>(() => ({
    asignar: (documentos, reparto) => guardar({ k: "compra_reparto", documentos, reparto }),
    clasificar: (d, a) => guardar({ k: "compra_clase", id: d.id, nombre: d.nombre, a }),
  }), [guardar]);
  return (
    <div className="space-y-2">
      <p className="max-w-3xl text-[13px] text-ink-muted">Cada envío con sus documentos (DIN, flete, agente) frente a lo que estimaban las cotizaciones. Con «Asignar a ventas» se reparte cada documento entre las ventas que pagó, en %; mientras no haya documento real, cada venta usa el costo estimado (≈). Montos netos.</p>
      <ImportacionesSection key={n} store={store} />
    </div>
  );
}
