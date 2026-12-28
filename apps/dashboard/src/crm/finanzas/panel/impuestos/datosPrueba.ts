/** Test data for the tax blocks: the shared fictional fixture plus a debt with Tesorería, two agreements, the next F29 and the renta. Invented values. */
import { fixtureSnapshot } from "../snapshot/fixture";
import type { Convenio, PanelSnapshot } from "../snapshot/types";

const fuente = "Fixture de prueba";

/** An agreement as the snapshot gives it: its instalments `[number, due, state]`, each of `cuota` pesos. */
function conv(id: string, resolucion: string, giros: number[], condonacion: boolean, qs: Array<[number, string, "pagada" | "atrasada" | "por_pagar"]>, cuota: number): Convenio {
  const cuotas = qs.map(([numero, vence, estado]) => ({ id: `${id}-q${numero}`, version: 1, numero, vence, monto: cuota, pagada_el: estado === "pagada" ? vence : null, pagado: estado === "pagada" ? cuota : null, estado }));
  const sig = cuotas.find((q) => q.estado !== "pagada");
  const n = (e: string) => cuotas.filter((q) => q.estado === e).length;
  return {
    id, resolucion, acordado_el: "2026-10-01", giros, total_clp: cuota * qs.length, con_condonacion: condonacion, nota: null, cuotas,
    pagadas: n("pagada"), atrasadas: n("atrasada"), por_pagar: n("por_pagar"), monto_pagado: cuota * n("pagada"), monto_atrasado: cuota * n("atrasada"), monto_que_falta: cuota * (n("atrasada") + n("por_pagar")),
    cuota: sig ? cuota : null, impagas: n("atrasada"), impaga_detalle: n("atrasada") ? "n.º 2 del 30-11" : null, proxima: sig?.vence ?? null, proxima_n: sig?.numero ?? null, ultima: cuotas[cuotas.length - 1].vence, fuente,
  };
}

export function conImpuestos(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.calendario.hasta = "2027-03-25";
  S.impuestos = {
    ...S.impuestos,
    periodos_f29: [
      { periodo: "2026-09", version: 2, debito: 400000, credito: 305000, remanente_anterior: 0, ppm_tasa: 0.00125, ppm: 500, total_f29: 100500, pagado_el: "2026-10-20", pagado: 100500, fuente },
      { periodo: "2026-11", version: 1, debito: 190000, credito: 114000, remanente_anterior: 0, ppm_tasa: 0.00125, ppm: 1250, total_f29: 77250, pagado_el: "2026-12-12", pagado: 77250, fuente },
    ],
    convenios: [
      conv("conv-1", "R-1001", [9001], false, [
        [1, "2026-10-31", "pagada"], [2, "2026-11-30", "atrasada"], [3, "2026-12-31", "por_pagar"], [4, "2027-01-31", "por_pagar"],
      ], 20000),
      conv("conv-2", "R-1002", [9001], true, [
        [1, "2026-11-30", "pagada"], [2, "2026-12-31", "por_pagar"], [3, "2027-01-31", "por_pagar"],
      ], 10000),
    ],
    deuda_tgr: null,
    giro_sin_convenio: { folio: 9002, saldo_sii: 400000, total_tgr: null, vencido_desde: "2026-11-20", fuente },
    giros: [
      { id: "giro-1", documents: [], en_convenio_anotado: true, folio: 9001, periodo: "2026-07", emitido: "2026-08-05", vence: "2026-08-31", saldo_sii: 280000, estado: "Vencido", convenio: "R-1001", vencido: true, total_con_recargos_tgr: null, fuente },
      { id: "giro-2", documents: [], en_convenio_anotado: false, folio: 9002, periodo: "2026-08", emitido: "2026-09-05", vence: "2026-11-20", saldo_sii: 400000, estado: "Vencido", convenio: null, vencido: true, total_con_recargos_tgr: null, fuente },
    ],
    siguiente_f29: { periodo: "2027-01", vence: "2027-02-22", a_pagar: null, falta: "depende de la importación", rango: { min: 180000, max: 620000, fuente } },
    renta_at2027: { estimado: true, base_si_pagos_dic_se_deducen: 4000000, impuesto_aprox: 500000, base_si_no: 5500000, impuesto_aprox_si_no: 720000, fuente },
  };
  return S;
}
