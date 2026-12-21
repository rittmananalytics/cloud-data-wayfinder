import { lazy, Suspense, useEffect, useState } from "react";
import { Navigate, Route, Routes, useLocation, useParams } from "react-router-dom";
import { api, Me, SIGNED_OUT_EVENT } from "./api";
import { SessionContext } from "./auth/session";
import Nav from "./components/Nav";
import Palette from "./components/Palette";
import AddDataPage from "./pages/AddDataPage";
import AdminPage from "./pages/AdminPage";
import AnalyzePage from "./pages/AnalyzePage";
import AssistantsPage from "./pages/AssistantsPage";
import DashboardPage from "./pages/DashboardPage";
import DashboardsPage from "./pages/DashboardsPage";
import LibraryPage from "./pages/LibraryPage";
import ModuleHome from "./pages/ModuleHome";
import SharedDashboardPage from "./pages/SharedDashboardPage";
import SignInPage from "./pages/SignInPage";
import WranglePage from "./pages/WranglePage";
import { WorkspaceProvider } from "./workspace";

// The user guide carries its own text and screenshots, so it loads only when opened.
const HelpPage = lazy(() => import("./pages/HelpPage"));

/** Sends an address from version 1 to its page in version 2, keeping the filters. */
function Moved({ to }: { to: (p: Record<string, string>) => string }) {
  const params = useParams() as Record<string, string>;
  const { search } = useLocation();
  return <Navigate to={to(params) + search} replace />;
}

function Home() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  if (params.get("tab") !== "projects") return <LibraryPage />;
  const dataset = params.get("dataset");
  return <Navigate to={`/dashboards${dataset ? `?${new URLSearchParams({ dataset })}` : ""}`} replace />;
}

const ds = (id: string) => `/datasets/${encodeURIComponent(id)}`;

export default function App() {
  const [me, setMe] = useState<Me | null>(null);
  const [error, setError] = useState("");
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    api.me().then(setMe).catch((e) => setError(String(e.message ?? e)));
    const signedOut = () => setMe((m) => (m && m.auth === "google" ? { ...m, user: null } : m));
    window.addEventListener(SIGNED_OUT_EVENT, signedOut);
    return () => window.removeEventListener(SIGNED_OUT_EVENT, signedOut);
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setSearching((s) => !s);
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);

  if (error) return <p className="error page-error">Cloud Data Wayfinder is not reachable: {error}</p>;
  if (!me) return null;
  if (me.auth === "google" && !me.user) return <SignInPage />;

  return (
    <SessionContext.Provider value={me}>
      <WorkspaceProvider>
        <div className="app">
          <Nav onSearch={() => setSearching(true)} />
          <main className="app-main">
            <div className="sheet">
              <Routes>
                <Route path="/" element={<Home />} />
                <Route path="/add" element={<AddDataPage />} />
                <Route path="/analyze" element={<ModuleHome module="analyze" />} />
                <Route path="/wrangle" element={<ModuleHome module="wrangle" />} />
                <Route path="/datasets/:id/analyze" element={<AnalyzePage />} />
                <Route path="/datasets/:id/wrangle" element={<WranglePage />} />
                <Route path="/dashboards" element={<DashboardsPage />} />
                <Route path="/dashboards/:pid" element={<DashboardPage />} />
                <Route path="/dashboards/:pid/pages/:pageId" element={<DashboardPage />} />
                <Route path="/shared/:shareId" element={<SharedDashboardPage />} />
                <Route path="/shared/:shareId/pages/:pageId" element={<SharedDashboardPage />} />
                <Route path="/assistants" element={<AssistantsPage />} />
                <Route path="/admin" element={<AdminPage />} />
                <Route path="/help" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
                <Route path="/help/:page" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
                <Route path="/datasets/:id/explore" element={<Moved to={(p) => `${ds(p.id)}/analyze`} />} />
                <Route path="/datasets/:id/transform" element={<Moved to={(p) => `${ds(p.id)}/wrangle`} />} />
                <Route path="/projects/:pid" element={<Moved to={(p) => `/dashboards/${p.pid}`} />} />
                <Route path="/projects/:pid/pages/:pageId" element={<Moved to={(p) => `/dashboards/${p.pid}/pages/${p.pageId}`} />} />
                <Route path="*" element={<div className="empty"><p>There is no page at this address.</p></div>} />
              </Routes>
            </div>
          </main>
        </div>
        {searching && <Palette onClose={() => setSearching(false)} />}
      </WorkspaceProvider>
    </SessionContext.Provider>
  );
}
