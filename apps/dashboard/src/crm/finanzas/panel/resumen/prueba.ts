/** Test-only helper: a fictional snapshot with two unconfirmed transfers, an alert-worthy import need and one pending registration. */
import { fixtureSnapshot } from "../snapshot/fixture";
import type { MovimientoSocio, PanelSnapshot } from "../snapshot/types";

const traspaso = (id: string, tipo: MovimientoSocio["tipo"], monto: number, fecha: string): MovimientoSocio => ({
  ...fixtureSnapshot.movimientos.socios[2], id, tipo, tipo_texto: tipo, socio: tipo === "retiro" ? "tatiana" : "sebastian", monto, fecha, confirmado: false, estado: "por_confirmar", comprobante: false, notas: `Nota ${id}`,
});

export function snapshotDePrueba(): PanelSnapshot {
  const S = structuredClone(fixtureSnapshot);
  S.movimientos.socios = [...S.movimientos.socios.slice(0, 3), traspaso("m4", "entrega", 520000, "2026-12-21")];
  S.socios.tatiana.adelanto_tomado = { ...S.socios.tatiana.adelanto_tomado, por_confirmar: 240000, confirmado: 0 };
  S.socios.sebastian.capital_puesto = { ...S.socios.sebastian.capital_puesto, por_confirmar: 520000, confirmado: 1800000, clp: 2320000, n: 2 };
  S.movimientos.resumen = { ...S.movimientos.resumen, n_por_confirmar: 2, n_confirmados: 2, n_traspasos: 4 };
  S.calendario.aporte_sebastian = {
    total: 710000,
    total_con_fecha: 520000,
    items: [{ fecha: "2027-01-13", monto: 520000, texto: "Flete, aduana e IVA de importación del envío ficticio", estimado: true }, { fecha: null, monto: 190000, texto: "Arancel sin día", estimado: true }],
  };
  S.pendientes = [...S.pendientes, { id: "p2", tipo: "impuesto", texto: "Registrar el F29 de noviembre", caso: null, fuente: "Fixture de prueba", bloquea_cifras: true }];
  return S;
}
