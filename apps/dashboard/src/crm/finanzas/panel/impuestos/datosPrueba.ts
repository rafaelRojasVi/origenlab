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
      { ...conv("conv-1", "R-1001", [9001], false, [
        [1, "2026-10-31", "pagada"], [2, "2026-11-30", "atrasada"], [3, "2026-12-31", "por_pagar"], [4, "2027-01-31", "por_pagar"],
      ], 20000), caducidad: { nivel: "riesgo", atrasadas: 1, limite: 3, tercera_impaga: "2027-01-31", texto: "Hay 1 cuota impaga (la 2). Con 3 cuotas impagas el convenio caduca; si no se paga ninguna, la tercera impaga sería la 4, del 31-01-2027.", nota: "Regla general de Tesorería. Si la tercera cuota cuenta desde su vencimiento o con plazo de gracia: sin verificar." } },
      conv("conv-2", "R-1002", [9001], true, [
        [1, "2026-11-30", "pagada"], [2, "2026-12-31", "por_pagar"], [3, "2027-01-31", "por_pagar"],
      ], 10000),
    ],
    deuda_tgr: { total_con_recargos: 452000, saldo_sii: 400000, leido_el: "2026-12-24", giros_leidos: 1, giros_total: 3, fuente: "Tesorería, certificado de deuda leído el 24-12-2026", nota: "El saldo del SII no incluye reajuste, interés ni multa." },
    giro_sin_convenio: { folio: 9002, saldo_sii: 400000, total_tgr: 452000, vencido_desde: "2026-11-20", tgr_leido_el: "2026-12-24", fuente },
    giros_sin_lectura: [{ folio: 9003, periodo: "2026-09", vencido_desde: "2026-12-01", saldo_sii: 150000, sii_leido_el: "2026-12-11", convenio_sii: null, texto: "sin lectura de Tesorería: no sabemos si tiene convenio" }],
    alertas_fiscales: [
      { id: "convenio-R-1001", tipo: "convenio", nivel: "warn", titulo: "Convenio R-1001: riesgo de caducar", texto: "1 cuota(s) impaga(s) (la 2).", monto: 20000, base: "impuesto", estimado: false, fecha: "2027-01-31", verificado: true, fuente, detalle: ["Regla general de Tesorería; cómo cuenta la tercera: sin verificar."] },
      { id: "renta", tipo: "renta", nivel: "warn", titulo: "Renta de abril: el PPM no la cubre", texto: "La ganancia cobrada en diciembre (≈ $ 4.000.000 neto) pagaría ≈ $ 500.000 en abril de 2027; el PPM es $ 5.000.", monto: 500000, base: "neto", estimado: true, fecha: null, verificado: true, fuente: "Circular 53/2025", detalle: ["Tasa 12,5 %.", "El régimen Pro Pyme se infiere: confírmalo en SII › Mis datos."] },
      { id: "cierre_de_ano", tipo: "cierre_de_ano", nivel: "warn", titulo: "Fin de año: un gasto baja el impuesto de 2026 solo si se paga antes del 31-12", texto: "Quedan 3 días.", monto: 900000, base: "estimado", estimado: true, fecha: "2026-12-31", verificado: true, fuente, detalle: ["Flete: ≈ $ 900.000 neto"] },
    ],
    giros: [
      { id: "giro-1", documents: [], en_convenio_anotado: true, folio: 9001, periodo: "2026-07", emitido: "2026-08-05", vence: "2026-08-31", saldo_sii: 280000, estado: "Vencido", convenio: "R-1001", vencido: true, total_con_recargos_tgr: null, estado_convenio: "con_convenio", fuente },
      { id: "giro-2", documents: [], en_convenio_anotado: false, folio: 9002, periodo: "2026-08", emitido: "2026-09-05", vence: "2026-11-20", saldo_sii: 400000, estado: "Vencido", convenio: null, vencido: true, total_con_recargos_tgr: 452000, estado_convenio: "sin_convenio", tgr_leido_el: "2026-12-24", fuente },
      { id: "giro-3", documents: [], en_convenio_anotado: false, folio: 9003, periodo: "2026-09", emitido: "2026-10-05", vence: "2026-12-01", saldo_sii: 150000, estado: "Vencido", convenio: null, vencido: true, total_con_recargos_tgr: null, estado_convenio: "sin_lectura", sii_leido_el: "2026-12-11", fuente },
    ],
    siguiente_f29: { periodo: "2027-01", vence: "2027-02-22", a_pagar: null, solo_iva: false, falta: "depende de la importación", rango: { min: 180000, max: 620000, fuente } },
    renta_at2027: { estimado: true, base_si_pagos_dic_se_deducen: 4000000, impuesto_aprox: 500000, base_si_no: 5500000, impuesto_aprox_si_no: 720000, fuente },
  };
  return S;
}
