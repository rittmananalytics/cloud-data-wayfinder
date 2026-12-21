import { useEffect, useState } from "react";
import { Link, Navigate } from "react-router-dom";
import { api, Dataset, formatCount, workspace } from "../api";
import Icon from "../components/Icon";
import { PageHead } from "../components/ui";
import { datasetIcon, sourceLabel } from "../library/source";

const TEXT = {
  analyze: { title: "Analyze", ask: "Choose a data set to analyze" },
  wrangle: { title: "Wrangle", ask: "Choose a data set to clean and reshape" },
};

/** Analyze or Wrangle with no data set in the address: back to the last one used, or a list to choose from. */
export default function ModuleHome({ module }: { module: "analyze" | "wrangle" }) {
  const [go, setGo] = useState("");
  const [items, setItems] = useState<Dataset[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    let live = true;
    setGo("");
    setItems(null);
    (async () => {
      const recent = await workspace.recent(50).catch(() => []);
      if (!live) return;
      const last = recent.find((w) => w.module === module);
      if (last) { setGo(last.path || `/datasets/${encodeURIComponent(last.ref)}/${module}`); return; }
      const found = await api.search({ sort: "updated" });
      if (live) setItems(found.items);
    })().catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
  }, [module]);

  if (go) return <Navigate to={go} replace />;
  const { title, ask } = TEXT[module];
  return (
    <>
      <PageHead title={title} sub={items?.length ? ask : undefined} />
      <div className="page-body">
        {error && <p className="error">{error}</p>}
        {items?.length === 0 && (
          <div className="empty panel">
            <p>There are no data sets yet. Add a BigQuery table, files from Cloud Storage or a file from your computer.</p>
            <Link className="btn primary" to="/add"><Icon name="plus" size={16} />Add data</Link>
          </div>
        )}
        {items && items.length > 0 && (
          <ul className="chooser panel" aria-label="Data sets">
            {items.map((d) => (
              <li key={d.id}>
                <Link to={`/datasets/${encodeURIComponent(d.id)}/${module}`}>
                  <span className="ds-icon"><Icon name={datasetIcon(d)} size={17} /></span>
                  <strong>{d.name}</strong>
                  <span className="muted">{sourceLabel(d)}</span>
                  <span className="muted num">{formatCount(d.num_rows)} rows</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}
