import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "@fontsource-variable/inter";
import "./styles.css";

// A dashboard inside another application has no menu and no sign-in, so it loads without the rest.
const embedded = window.location.pathname.replace(/\/+$/, "") === "/embed";
const EmbedPage = lazy(() => import("./embed/EmbedPage"));

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    {embedded ? <Suspense fallback={null}><EmbedPage /></Suspense> : (
      <BrowserRouter>
        <App />
      </BrowserRouter>
    )}
  </StrictMode>,
);
