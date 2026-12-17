/** «Subir CSV del SII» for Facturas: sales (`import-invoices`) or purchases (`import-sii-purchases`), several files at once. Same commands as the old pages. */
import { useRef, useState } from "react";
import { importInvoices, type ImportResult } from "../../pagos/invoiceApi";
import { Button, toast } from "../../ui";
import { financeRefusal, importSiiPurchases, type ImportPurchasesResult } from "../financeApi";

const SKIP: Record<string, string> = { nota_de_credito: "notas de crédito", monto_no_positivo: "sin monto", repetido_en_el_archivo: "repetidos en el archivo", mercaderia_o_flete: "mercadería o flete: va como pedido a proveedor" };

export function salesSummary(r: ImportResult[]): string {
  const sum = (k: "imported" | "already_on_record" | "attached_to_case") => r.reduce((n, x) => n + x[k], 0);
  const parts = [`${sum("imported")} facturas nuevas`];
  if (sum("already_on_record")) parts.push(`${sum("already_on_record")} ya estaban`);
  if (sum("attached_to_case")) parts.push(`${sum("attached_to_case")} asignadas a su venta`);
  return parts.join(" · ");
}

export function purchasesSummary(r: ImportPurchasesResult[]): string {
  const parts = [`${r.reduce((n, x) => n + x.added, 0)} agregadas`, `${r.reduce((n, x) => n + x.already_on_record, 0)} ya estaban`];
  const why: Record<string, number> = {};
  for (const x of r) for (const k of x.skipped) why[k.reason] = (why[k.reason] ?? 0) + 1;
  for (const [k, n] of Object.entries(why)) parts.push(`${n} omitidas (${SKIP[k] ?? k})`);
  return parts.join(" · ");
}

export function SiiUpload({ side, onDone }: { side: "compra" | "venta"; onDone: () => void }) {
  const pick = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  async function upload(files: FileList | null) {
    const list = files ? Array.from(files) : [];
    if (!list.length) return;
    setBusy(true);
    const sales: ImportResult[] = []; const buys: ImportPurchasesResult[] = [];
    try {
      for (const f of list) { if (side === "venta") sales.push(await importInvoices(f)); else buys.push(await importSiiPurchases(f)); }
      toast(`Listo: ${side === "venta" ? salesSummary(sales) : purchasesSummary(buys)}.`, "good");
    } catch (err) {
      const done = side === "venta" ? sales.length : buys.length;
      toast(`${financeRefusal(err)?.message ?? (err instanceof Error ? err.message : "No se pudo subir el archivo")}${done ? ` (${done} archivo${done === 1 ? "" : "s"} sí se subió)` : ""}`, "bad");
    } finally { setBusy(false); if (pick.current) pick.current.value = ""; onDone(); }
  }
  return (
    <>
      <input ref={pick} type="file" accept=".csv,text/csv" multiple className="hidden" aria-label={side === "venta" ? "Archivo CSV de ventas del SII" : "Archivo CSV de compras del SII"} onChange={(e) => void upload(e.target.files)} />
      <Button variant="secondary" disabled={busy} onClick={() => pick.current?.click()}>{busy ? "Subiendo…" : side === "venta" ? "Subir CSV de ventas del SII" : "Subir CSV de compras del SII"}</Button>
    </>
  );
}
