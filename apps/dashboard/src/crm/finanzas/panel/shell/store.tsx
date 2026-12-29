/**
 * The panel's store: ONE snapshot read from `GET /v2/workspace/finance/panel`, the open «Registrar» preset, and `guardar`:
 * the only way a tab saves. `guardar(accion)` = (optional trivial patch for instant feedback) → the command → reload the
 * snapshot, which is the truth → a toast that says what changed, with «Deshacer» sending the inverse command. A refusal puts
 * the screen back and shows the dashboard's own refusal text. Mounted once by `CrmApp`; loads the first time the section opens.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useReducer, useRef, type ReactNode } from "react";
import { refusalOfError } from "../../../../api/refusalEnvelope";
import { crmHash, type CrmSection } from "../../../crmRoute";
import { toast } from "../../../ui";
import { classifyError, type ResourceState } from "../../../useResource";
import { plainError } from "../../nueva/plainError";
import { moneyText } from "../kit/Monto";
import { loadPanelSnapshot } from "../snapshot/loader";
import type { PanelSnapshot, PanelTab, RegistrarPreset } from "../snapshot/types";
import { AccionError, ctxReal, ejecutar, settleSent, type Accion, type Ctx } from "./acciones";
import { CABEZA_SEBASTIAN, CABEZA_TATIANA } from "./palabras";

export type PanelCarga = ResourceState<PanelSnapshot>;

interface State {
  carga: PanelCarga;
  registrar: RegistrarPreset | null;
  /** Proposals the person hid with «Ocultar»: view state only (they come back when the page is reloaded). */
  ocultas: ReadonlySet<string>;
  guardando: boolean;
}

type Action =
  | { type: "carga"; carga: PanelCarga }
  | { type: "S"; S: PanelSnapshot }
  | { type: "guardando"; on: boolean }
  | { type: "registrar"; preset: RegistrarPreset | null }
  | { type: "ocultas"; next: (prev: ReadonlySet<string>) => ReadonlySet<string> };

export function reducer(state: State, action: Action): State {
  switch (action.type) {
    case "carga":
      return { ...state, carga: action.carga };
    case "S":
      return { ...state, carga: { kind: "ready", data: action.S } };
    case "guardando":
      return { ...state, guardando: action.on };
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

/** The two partner headlines of Resumen (Tatiana's «queda hoy», Sebastián's «puso − le volvió») before → after, from two snapshots the API produced. */
export function cambioDeCifras(antes: PanelSnapshot, despues: PanelSnapshot): string {
  const par = (a: number | null, b: number | null) => (a === b ? `${moneyText(b)} (igual)` : `${moneyText(a)} → ${moneyText(b)}`);
  return `${CABEZA_TATIANA} ${par(antes.socios.tatiana.queda_hoy.clp, despues.socios.tatiana.queda_hoy.clp)}. ${CABEZA_SEBASTIAN} ${par(antes.socios.sebastian.puso_menos_le_volvio.clp, despues.socios.sebastian.puso_menos_le_volvio.clp)}.`;
}

/** The outcome is known: the server refused (nothing was saved) or the action itself said what it did and did not do. Anything else is a doubt. */
const sabido = (err: unknown): boolean => err instanceof AccionError || refusalOfError(err) !== null;
const textoDe = (err: unknown): string => (err instanceof AccionError ? err.message : plainError(err));

export interface GuardarOpciones {
  /** A trivial patch (add a row, flip a flag) shown while the command runs; no money arithmetic. The reload replaces it. */
  optimista?: (S: PanelSnapshot) => PanelSnapshot;
  /** Runs once the save went through and the snapshot is reloaded (close a drawer, …). */
  alTerminar?: () => void;
}

export interface PanelApi {
  carga: PanelCarga;
  /** A save is on its way: a second one waits. */
  guardando: boolean;
  /** Save one thing (see `Accion`). Resolves true when the API accepted it. */
  guardar: (accion: Accion, opciones?: GuardarOpciones) => Promise<boolean>;
  /** Read the snapshot again (the «Reintentar» of the error state). */
  recargar: () => void;
  /** Read it again without the loading screen (after something outside `guardar`, like uploading the SII's file). */
  refrescar: () => Promise<void>;
  registrarAbrir: (preset?: RegistrarPreset) => void;
  registrarCerrar: () => void;
  /** The open preset, or null when the drawer is closed. */
  registrar: RegistrarPreset | null;
  /** Hidden proposals of «Por registrar» (view state; see `setOcultas`). */
  ocultas: ReadonlySet<string>;
  setOcultas: (next: (prev: ReadonlySet<string>) => ReadonlySet<string>) => void;
  /** Go to a tab (and to one sale: the case UUID `Venta.caso_id`). */
  ir: (tab: PanelTab, id?: string | null) => void;
}

/** What the tabs get: the API plus a snapshot that is certainly there. */
export type Panel = PanelApi & { S: PanelSnapshot };
type Store = PanelApi & { S: PanelSnapshot | null };

const PanelContext = createContext<Store | null>(null);

export function PanelProvider({ active = true, initial = null, ctx = ctxReal, children }: { active?: boolean; initial?: PanelSnapshot | null; ctx?: Ctx; children: ReactNode }) {
  const [state, dispatch] = useReducer(reducer, { carga: initial ? { kind: "ready", data: initial } : { kind: "loading" }, registrar: null, ocultas: new Set<string>(), guardando: false } satisfies State);
  const S = state.carga.kind === "ready" ? state.carga.data : null;
  const ref = useRef({ S, guardando: false });
  ref.current.S = S;

  const leer = useCallback(async (): Promise<PanelSnapshot> => {
    const nueva = await loadPanelSnapshot();
    dispatch({ type: "S", S: nueva });
    ref.current.S = nueva;
    return nueva;
  }, []);
  const recargar = useCallback(() => {
    dispatch({ type: "carga", carga: { kind: "loading" } });
    leer().catch((err) => dispatch({ type: "carga", carga: classifyError(err) }));
  }, [leer]);

  const refrescar = useCallback(async () => { try { await leer(); } catch { toast("No se pudo leer el panel de nuevo: recarga la página.", "warn"); } }, [leer]);

  const started = useRef(initial !== null);
  useEffect(() => {
    if (!active || started.current) return;
    started.current = true;
    recargar();
  }, [active, recargar]);

  const guardar = useCallback<PanelApi["guardar"]>(async (accion, opciones = {}) => {
    const r = ref.current;
    if (!r.S) return false;
    if (r.guardando) { toast("Ya se está guardando otra cosa: espera un momento.", "warn"); return false; }
    r.guardando = true;
    dispatch({ type: "guardando", on: true });
    const antes = r.S;
    if (opciones.optimista) dispatch({ type: "S", S: opciones.optimista(antes) });
    try {
      const hecho = await ejecutar(accion, ctx, antes);
      settleSent();
      let texto = hecho.mensaje;
      try { texto = `${hecho.mensaje} ${cambioDeCifras(antes, await leer())}`; } catch { toast("Se guardó, pero no se pudo leer el panel de nuevo: recarga la página.", "warn"); }
      toast(texto, "good", hecho.deshacer ? { action: { label: "Deshacer", onClick: () => void deshacer(hecho.deshacer!) } } : {});
      opciones.alTerminar?.();
      return true;
    } catch (err) {
      dispatch({ type: "S", S: antes });
      settleSent(err);
      // A refusal says nothing was saved. Anything else (a lost connection, a timeout, a step that failed halfway) does not: say so, and read the truth.
      toast(sabido(err) ? textoDe(err) : "No llegó la respuesta (revisa la conexión). No sabemos si se guardó: revisa lo que quedó.", "bad", { sticky: !sabido(err) });
      await leer().catch(() => toast("No se pudo leer el panel de nuevo: recarga la página.", "warn"));
      return false;
    } finally {
      r.guardando = false;
      dispatch({ type: "guardando", on: false });
    }
    async function deshacer(run: () => Promise<void>) {
      if (r.guardando) { toast("Ya se está guardando otra cosa: espera un momento.", "warn"); return; }
      r.guardando = true;
      dispatch({ type: "guardando", on: true });
      try {
        await run();
        const despues = await leer();
        toast(`Deshecho. ${cambioDeCifras(antes, despues)}`, "good");
      } catch (err) {
        toast(sabido(err) ? textoDe(err) : "No llegó la respuesta (revisa la conexión). No sabemos si se deshizo: revisa lo que quedó.", "bad", { sticky: !sabido(err) });
        await leer().catch(() => toast("No se pudo leer el panel de nuevo: recarga la página.", "warn"));
      } finally {
        r.guardando = false;
        dispatch({ type: "guardando", on: false });
      }
    }
  }, [ctx, leer]);

  const registrarAbrir = useCallback((preset: RegistrarPreset = {}) => dispatch({ type: "registrar", preset }), []);
  const registrarCerrar = useCallback(() => dispatch({ type: "registrar", preset: null }), []);
  const setOcultas = useCallback<PanelApi["setOcultas"]>((next) => dispatch({ type: "ocultas", next }), []);
  const ir = useCallback<PanelApi["ir"]>((tab, id) => {
    window.location.hash = crmHash(TAB_SECTION[tab], id);
    window.scrollTo?.({ top: 0 });
  }, []);

  const value = useMemo<Store>(
    () => ({ carga: state.carga, S, guardando: state.guardando, guardar, recargar, refrescar, registrarAbrir, registrarCerrar, registrar: state.registrar, ocultas: state.ocultas, setOcultas, ir }),
    [state, S, guardar, recargar, refrescar, registrarAbrir, registrarCerrar, setOcultas, ir],
  );
  return <PanelContext.Provider value={value}>{children}</PanelContext.Provider>;
}

/** For the shell only: the snapshot may still be loading or failed. */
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
