import { lazy, Suspense, useEffect, useState } from "react";
import { Link, Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { api, Me, SIGNED_OUT_EVENT } from "./api";
import { SessionContext } from "./auth/session";
import Header from "./components/Header";
import AdminPage from "./pages/AdminPage";
import AssistantsPage from "./pages/AssistantsPage";
import FlowPage from "./pages/FlowPage";
import LibraryPage from "./pages/LibraryPage";
import DashboardPage from "./pages/DashboardPage";
import AnalyzePage from "./pages/AnalyzePage";
import SharedDashboardPage from "./pages/SharedDashboardPage";
import SignInPage from "./pages/SignInPage";
import WranglePage from "./pages/WranglePage";

// The user guide carries its own text and screenshots, so it loads only when opened.
const HelpPage = lazy(() => import("./pages/HelpPage"));

/** Sends an earlier address to its page now, keeping the filters. */
function Moved({ to }: { to: (p: Record<string, string>) => string }) {
  const params = useParams() as Record<string, string>;
  const { search } = useLocation();
  return <Navigate to={to(params) + search} replace />;
}

function Home() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get("tab") !== "projects") return <LibraryPage key="library" />;
  const dataset = params.get("dataset");
  return <Navigate to={`/dashboards${dataset ? `?${new URLSearchParams({ dataset })}` : ""}`} replace />;
}

const ds = (id: string) => `/datasets/${encodeURIComponent(id)}`;

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.me().then(setMe).catch((e) => setError(String(e.message ?? e)));
    const signedOut = () => setMe((m) => (m && m.auth === "google" ? { ...m, user: null } : m));
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, []);

  if (error) return <p className="error page-error">Cloud Data Wayfinder is not reachable: {error}</p>;
  if (!me) return null;
  if (me.auth === "google" && !me.user) return <SignInPage />;

  return (
    <SessionContext.Provider value={me}>
      <div className="app">
        <Header />
        <main className="app-main">
          <Routes>
            <Route path="/" element={<Home />} />
            <Route path="/wrangles" element={<LibraryPage key="wrangles" />} />
            <Route path="/dashboards" element={<LibraryPage key="dashboards" />} />
            <Route path="/flows" element={<LibraryPage key="flows" />} />
            <Route path="/flows/:id" element={<FlowPage />} />
            <Route path="/datasets/:id/analyze" element={<AnalyzePage />} />
            <Route path="/datasets/:id/wrangle" element={<WranglePage />} />
            <Route path="/dashboards/:pid" element={<DashboardPage />} />
            <Route path="/dashboards/:pid/pages/:pageId" element={<DashboardPage />} />
            <Route path="/shared/:shareId" element={<SharedDashboardPage />} />
            <Route path="/shared/:shareId/pages/:pageId" element={<SharedDashboardPage />} />
            <Route path="/assistants" element={<AssistantsPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/help" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
            <Route path="/help/:page" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
            <Route path="/add" element={<Navigate to="/?add" replace />} />
            <Route path="/analyze" element={<Navigate to="/" replace />} />
            <Route path="/wrangle" element={<Navigate to="/wrangles" replace />} />
            <Route path="/datasets/:id/explore" element={<Moved to={(p) => `${ds(p.id)}/analyze`} />} />
            <Route path="/datasets/:id/transform" element={<Moved to={(p) => `${ds(p.id)}/wrangle`} />} />
            <Route path="/projects/:pid" element={<Moved to={(p) => `/dashboards/${p.pid}`} />} />
            <Route path="/projects/:pid/pages/:pageId" element={<Moved to={(p) => `/dashboards/${p.pid}/pages/${p.pageId}`} />} />
            <Route path="*" element={<div className="page-message">There is no page at this address. <Link to="/">Library</Link></div>} />
          </Routes>
        </main>
      </div>
    </SessionContext.Provider>
  );
}
