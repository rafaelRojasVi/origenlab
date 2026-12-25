/**
 * The panel's store: ONE snapshot, a pure `apply` with an undo stack, the open «Registrar» preset.
 * Mirrors the prototype's `FinApp.change`: a change re-renders the open tab and the calendar from
 * memory, nothing is fetched, and a toast offers «Deshacer».
 * Mounted once by `CrmApp` (so the snapshot and the undo stack survive a tab change); the snapshot
 * loads the first time the section opens.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { crmHash, type CrmSection } from "../../../crmRoute";
import { toast } from "../../../ui";
import { loadPanelSnapshot } from "../snapshot/loader";
import type { PanelSnapshot, PanelTab, RegistrarPreset } from "../snapshot/types";

export type PanelStatus = "loading" | "ready" | "empty";

interface State {
  status: PanelStatus;
  S: PanelSnapshot | null;
  undo: Array<{ label: string; S: PanelSnapshot }>;
  registrar: RegistrarPreset | null;
  /** Proposals the person hid with «No es esto» (ids); they stay hidden across tabs until shown again. */
  ocultas: ReadonlySet<string>;
}

type Action =
  | { type: "loaded"; S: PanelSnapshot | null }
  | { type: "apply"; label: string; mutate: (S: PanelSnapshot) => PanelSnapshot }
  | { type: "undo" }
  | { type: "registrar"; preset: RegistrarPreset | null }
  | { type: "ocultas"; next: (prev: ReadonlySet<string>) => ReadonlySet<string> };

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "loaded":
      return { ...state, S: action.S, status: action.S ? "ready" : "empty", undo: [] };
    case "apply":
      if (!state.S) return state;
      return { ...state, S: action.mutate(state.S), undo: [...state.undo, { label: action.label, S: state.S }] };
    case "undo": {
      const last = state.undo[state.undo.length - 1];
      return last ? { ...state, S: last.S, undo: state.undo.slice(0, -1) } : state;
    }
    case "registrar":
      return { ...state, registrar: action.preset };
    case "ocultas":
      return { ...state, ocultas: action.next(state.ocultas) };
  }
}

const TAB_SECTION: Record<PanelTab, CrmSection> = {
  resumen: "fn-resumen",
  ventas: "fn-ventas",
  movimientos: "fn-movimientos",
  papeles: "fn-papeles",
  impuestos: "fn-impuestos",
};

export interface PanelApi {
  status: PanelStatus;
  /** Replace the snapshot with `mutate(S)` (a PURE function: return a changed copy, never edit `S`), keep an undo step, toast «Deshacer». */
  apply: (label: string, mutate: (S: PanelSnapshot) => PanelSnapshot) => void;
  /** Undo the latest `apply` (the toast's «Deshacer» does the same). */
  undo: () => void;
  canUndo: boolean;
  /** Open the «Registrar» drawer, optionally with a preset. */
  registrarAbrir: (preset?: RegistrarPreset) => void;
  registrarCerrar: () => void;
  /** The open preset, or null when the drawer is closed. */
  registrar: RegistrarPreset | null;
  /** Hidden proposals of «Por registrar» (see `setOcultas`; the toast of each hide offers «Deshacer»). */
  ocultas: ReadonlySet<string>;
  setOcultas: (next: (prev: ReadonlySet<string>) => ReadonlySet<string>) => void;
  /** Go to a tab (and to one sale: the case UUID `Venta.caso_id`). */
  ir: (tab: PanelTab, id?: string | null) => void;
}

/** What the tabs get: the API plus a snapshot that is certainly there. */
export type Panel = PanelApi & { S: PanelSnapshot };
type Store = PanelApi & { S: PanelSnapshot | null };

const PanelContext = createContext<Store | null>(null);

export function PanelProvider({ active = true, initial = null, children }: { active?: boolean; initial?: PanelSnapshot | null; children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { status: initial ? "ready" : "loading", S: initial, undo: [], registrar: null, ocultas: new Set<string>() } satisfies State);
  const started = useRef(initial !== null);
  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    let live = true;
    loadPanelSnapshot().then((S) => live && dispatch({ type: "loaded", S }), () => live && dispatch({ type: "loaded", S: null }));
    return () => {
      live = false;
      started.current = false;
    };
  }, [active]);

  const hasS = state.S !== null;
  const undo = useCallback(() => dispatch({ type: "undo" }), []);
  const apply = useCallback<PanelApi["apply"]>(
    (label, mutate) => {
      if (!hasS) return;
      dispatch({ type: "apply", label, mutate });
      toast(label, "good", { action: { label: "Deshacer", onClick: undo } });
    },
    [hasS, undo],
  );
  const registrarAbrir = useCallback((preset: RegistrarPreset = {}) => dispatch({ type: "registrar", preset }), []);
  const registrarCerrar = useCallback(() => dispatch({ type: "registrar", preset: null }), []);
  const setOcultas = useCallback<PanelApi["setOcultas"]>((next) => dispatch({ type: "ocultas", next }), []);
  const ir = useCallback<PanelApi["ir"]>((tab, id) => {
    window.location.hash = crmHash(TAB_SECTION[tab], id);
    window.scrollTo?.({ top: 0 });
  }, []);

  const value = useMemo<Store>(
    () => ({ status: state.status, S: state.S, apply, undo, canUndo: state.undo.length > 0, registrarAbrir, registrarCerrar, registrar: state.registrar, ocultas: state.ocultas, setOcultas, ir }),
    [state, apply, undo, registrarAbrir, registrarCerrar, setOcultas, ir],
  );
  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}

/** For the shell only: the snapshot may still be loading or absent. */
export function usePanelStore(): Store {
  const store = useContext(PanelContext);
  if (!store) throw new Error("usePanel must be used inside <PanelProvider> (mounted by CrmApp)");
  return store;
}

/** For tabs and kit pieces rendered INSIDE `FinShell`: the snapshot is there. */
export function usePanel(): Panel {
  const store = usePanelStore();
  if (!store.S) throw new Error("usePanel must be used inside <FinShell>, which renders its content only once the snapshot is loaded");
  return store as Panel;
}
