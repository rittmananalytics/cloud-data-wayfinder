import { Route, Routes } from "react-router-dom";
import Header from "./components/Header";
import CatalogPage from "./pages/CatalogPage";
import DiscoverPage from "./pages/DiscoverPage";
import ExplorePage from "./pages/ExplorePage";
import TransformPage from "./pages/TransformPage";

export default function App() {
  return (
    <div className="app">
      <Header />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/datasets/:id/explore" element={<ExplorePage />} />
          <Route path="/datasets/:id/transform" element={<TransformPage />} />
          <Route path="/projects/:pid" element={<DiscoverPage />} />
          <Route path="/projects/:pid/pages/:pageId" element={<DiscoverPage />} />
        </Routes>
      </main>
    </div>
  );
}
