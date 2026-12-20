import { lazy, Suspense, useEffect, useState } from "react";
import { Route, Routes } from "react-router-dom";
import { api, Me, SIGNED_OUT_EVENT } from "./api";
import { SessionContext } from "./auth/session";
import Header from "./components/Header";
import AdminPage from "./pages/AdminPage";
import CatalogPage from "./pages/CatalogPage";
import DiscoverPage from "./pages/DiscoverPage";
import ExplorePage from "./pages/ExplorePage";
import SharedProjectPage from "./pages/SharedProjectPage";
import SignInPage from "./pages/SignInPage";
import TransformPage from "./pages/TransformPage";

// The user guide carries its own text and screenshots, so it loads only when opened.
const HelpPage = lazy(() => import("./pages/HelpPage"));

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
            <Route path="/" element={<CatalogPage />} />
            <Route path="/datasets/:id/explore" element={<ExplorePage />} />
            <Route path="/datasets/:id/transform" element={<TransformPage />} />
            <Route path="/projects/:pid" element={<DiscoverPage />} />
            <Route path="/projects/:pid/pages/:pageId" element={<DiscoverPage />} />
            <Route path="/shared/:shareId" element={<SharedProjectPage />} />
            <Route path="/shared/:shareId/pages/:pageId" element={<SharedProjectPage />} />
            <Route path="/admin" element={<AdminPage />} />
            <Route path="/help" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
            <Route path="/help/:page" element={<Suspense fallback={null}><HelpPage /></Suspense>} />
          </Routes>
        </main>
      </div>
    </SessionContext.Provider>
  );
}
