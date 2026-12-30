import { Component, type ErrorInfo, type ReactNode } from "react";
import { EmptyState, buttonClass } from "../crm/ui";

/** Last line of defence: one bad field must not leave a blank page. Reloading is the only exit. */
export class ErrorBoundary extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error("Dashboard render error", error, info.componentStack);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="mx-auto max-w-md p-6" role="alert">
        <EmptyState title="Algo salió mal en esta pantalla">
          Lo que ya guardaste está a salvo. Recarga la página para continuar.
        </EmptyState>
        <div className="mt-3 text-center">
          <button type="button" className={buttonClass("primary")} onClick={() => window.location.reload()}>
            Recargar
          </button>
        </div>
      </div>
    );
  }
}
