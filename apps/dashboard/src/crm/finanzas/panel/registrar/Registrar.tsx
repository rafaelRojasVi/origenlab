/**
 * STUB — owned by the registrar builder. The «¿Qué pasó?» drawer, opened with `registrarAbrir(preset?)`
 * and closed with `registrarCerrar()`; both live in `usePanel()`. It is mounted once by `FinShell`.
 */
import { Drawer } from "../../../ui";
import { usePanel } from "../shell/store";

export function Registrar() {
  const { registrar, registrarCerrar } = usePanel();
  return (
    <Drawer open={registrar !== null} onClose={registrarCerrar} title="¿Qué pasó?">
      <p className="p-4 text-[13px] text-ink">
        Registrar: en construcción. Llegó el preset <strong>{registrar?.tipo ?? "ninguno"}</strong>
        {registrar?.ventaId ? ` para la venta ${registrar.ventaId}` : ""}.
      </p>
    </Drawer>
  );
}
