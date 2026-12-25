/** Test data for the tax blocks: the shared fictional fixture plus a debt with Tesorería, two agreements, the next F29 and the renta. Invented values. */
import { fixtureSnapshot } from "../snapshot/fixture";
import type { PanelSnapshot } from "../snapshot/types";

const fuente = "Fixture de prueba";

export function conImpuestos(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.calendario.hasta = "2027-03-25";
  S.impuestos = {
    ...S.impuestos,
    periodos_f29: [
      { periodo: "2026-09", debito: 400000, credito: 305000, remanente_anterior: 0, ppm_tasa: 0.00125, ppm: 500, total_f29: 100500, pagado_el: "2026-10-20", pagado: 100500, fuente },
      { periodo: "2026-11", debito: 190000, credito: 114000, remanente_anterior: 0, ppm_tasa: 0.00125, ppm: 1250, total_f29: 77250, pagado_el: "2026-12-12", pagado: 77250, fuente },
    ],
    convenios: [
      { resolucion: 1001, giro: 9001, con_condonacion: false, cuota: 20000, impagas: 1, impaga_detalle: "n.º 2 del 30-11", proxima: "2026-12-31", proxima_n: 3, ultima: "2028-08-31", fuente },
      { resolucion: 1002, giro: 9001, con_condonacion: true, cuota: 10000, impagas: 0, proxima: "2026-12-31", proxima_n: 5, ultima: "2028-06-30", fuente },
    ],
    deuda_tgr: { total_con_recargos: 900000, neta: 800000, reajuste: 20000, interes: 30000, multa: 45000, cuotas_a_pagar_31_dic: 52000, cuota_mensual: 30000, fuente },
    giro_sin_convenio: { folio: 9002, saldo_sii: 400000, total_tgr: 460000, vencido_desde: "2026-11-20", fuente },
    giros: [
      { folio: 9001, periodo: "2026-07", emitido: "2026-08-05", vence: "2026-08-31", saldo_sii: 280000, estado: "Vencido", convenio: "1001", vencido: true, total_con_recargos_tgr: 330000, fuente },
      { folio: 9002, periodo: "2026-08", emitido: "2026-09-05", vence: "2026-11-20", saldo_sii: 400000, estado: "Vencido", convenio: null, vencido: true, total_con_recargos_tgr: 460000, fuente },
    ],
    siguiente_f29: { periodo: "2027-01", vence: "2027-02-22", a_pagar: null, falta: "depende de la importación", rango: { min: 180000, max: 620000, fuente } },
    renta_at2027: { estimado: true, base_si_pagos_dic_se_deducen: 4000000, impuesto_aprox: 500000, base_si_no: 5500000, impuesto_aprox_si_no: 720000, fuente },
  };
  return S;
}
