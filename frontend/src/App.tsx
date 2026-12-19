import { Route, Routes } from "react-router-dom";
import Header from "./components/Header";
import CatalogPage from "./pages/CatalogPage";
import ExplorePage from "./pages/ExplorePage";

export default function App() {
  return (
    <div className="app">
      <Header />
      <main className="app-main">
        <Routes>
          <Route path="/" element={<CatalogPage />} />
          <Route path="/datasets/:id/explore" element={<ExplorePage />} />
        </Routes>
      </main>
    </div>
  );
}
