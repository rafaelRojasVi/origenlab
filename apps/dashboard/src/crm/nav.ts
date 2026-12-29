import { CRM_NAV, type AreaKey, type CrmSection } from "./crmRoute";

export interface AreaTab {
  label: string;
  /** The pages of the tab, first one first. Two pages → a second row of links (Organizaciones · Personas). */
  sections: CrmSection[];
  /** Shown only to those who may quote (sales and admin). */
  quoting?: boolean;
  /** Shown only to an admin. */
  adminOnly?: boolean;
  /** How many things wait in this tab (a badge next to its name); none or 0 shows nothing. Filled by `visibleTabs`. */
  count?: number;
}

/** Counts per page (by the tab's first section), from the pages' own stores. */
export type TabCounts = Partial<Record<CrmSection, number>>;

export interface Area {
  key: AreaKey;
  label: string;
  tabs: AreaTab[];
}

/**
 * The five sections of the side nav and the tabs inside each (canvas `Main.dc.html`). «Hoy» has no
 * tabs in phase 1; Finanzas has four: Hoy · Ventas · Impuestos · Movimientos.
 */
export const AREAS: Area[] = [
  { key: "hoy", label: "Hoy", tabs: [] },
  {
    key: "ventas",
    label: "Ventas",
    tabs: [
      { label: "Pipeline", sections: ["oportunidades"] },
      { label: "Seguimiento", sections: ["seguimiento"] },
      { label: "Cotizaciones", sections: ["cotizador"], quoting: true },
      { label: "Clientes", sections: ["organizaciones", "personas"] },
      { label: "Llamadas", sections: ["llamadas", "buscar-telefono", "embudo"] },
      { label: "Listas y campañas", sections: ["prospectos", "marketing"] },
      { label: "Licitaciones", sections: ["licitaciones"] },
    ],
  },
  {
    key: "finanzas",
    label: "Finanzas",
    tabs: [
      { label: "Mi plata", sections: ["fin-plata"] },
      { label: "Gastos", sections: ["fin-gastos"] },
      { label: "Ventas", sections: ["fin-casos"] },
      { label: "Facturas", sections: ["fin-facturas"] },
      { label: "Impuestos", sections: ["fin-iva"] },
      { label: "Calendario", sections: ["fin-calendario"] },
    ],
  },
  {
    key: "finanzas-nuevo",
    label: "Finanzas (nuevo)",
    tabs: [
      { label: "Resumen", sections: ["fn-resumen"] },
      { label: "Ventas", sections: ["fn-ventas"] },
      { label: "Movimientos", sections: ["fn-movimientos"] },
      { label: "Papeles", sections: ["fn-papeles"] },
      { label: "Impuestos", sections: ["fn-impuestos"] },
    ],
  },
  {
    key: "catalogo",
    label: "Catálogo",
    tabs: [
      { label: "Productos", sections: ["catalogo"] },
      { label: "Catálogo web", sections: ["catalogo-web"], adminOnly: true },
    ],
  },
  {
    key: "ajustes",
    label: "Ajustes",
    tabs: [
      { label: "Operaciones", sections: ["datos"] },
      { label: "Historial", sections: ["historial"] },
      { label: "Meta y socios", sections: ["ajustes-meta"], adminOnly: true },
    ],
  },
];

export interface NavAccess {
  admin: boolean;
  mayQuote: boolean;
}

function allowed(item: { adminOnly?: boolean; quoting?: boolean }, access: NavAccess): boolean {
  return (!item.adminOnly || access.admin) && (!item.quoting || access.mayQuote);
}

/** The tabs of an area this operator sees, each with only the pages they may open. */
export function visibleTabs(area: Area, access: NavAccess, counts: TabCounts = {}): AreaTab[] {
  return area.tabs
    .filter((t) => allowed(t, access))
    .map((t) => ({ ...t, sections: t.sections.filter((s) => allowed(CRM_NAV.find((n) => n.id === s) ?? {}, access)), count: counts[t.sections[0]] }))
    .filter((t) => t.sections.length > 0);
}
