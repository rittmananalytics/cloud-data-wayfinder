import { lazy, StrictMode, Suspense } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter } from "react-router-dom";
import App from "./App";
import "@fontsource-variable/inter";
import "@fontsource/barlow/latin-400.css";
import "@fontsource/barlow/latin-ext-400.css";
import "@fontsource/barlow/latin-500.css";
import "@fontsource/barlow/latin-ext-500.css";
import "@fontsource/barlow/latin-600.css";
import "@fontsource/barlow/latin-ext-600.css";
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
