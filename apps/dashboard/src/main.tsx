import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { ErrorBoundary } from "./lib/ErrorBoundary";
import { installWriteWatch } from "./api/operatorClient";
import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource/ibm-plex-mono/500.css";
import "./index.css";

installWriteWatch();

const root = document.getElementById("root");
if (!root) {
  throw new Error("Root element #root not found");
}

createRoot(root).render(
  <StrictMode>
    <ErrorBoundary>
      <App />
    </ErrorBoundary>
  </StrictMode>,
);
