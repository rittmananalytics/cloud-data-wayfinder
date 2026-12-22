import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Dataset } from "../api";
import Icon from "../components/Icon";

/** Choose the data set to wrangle. */
export default function NewWrangleDialog({ onClose }: { onClose: () => void }) {
  const [all, setAll] = useState<Dataset[] | null>(null);
  const [filter, setFilter] = useState("");
  const [error, setError] = useState("");

  useEffect(() => {
    api.search({ sort: "name" }).then((r) => setAll(r.items)).catch((e) => setError(String(e.message ?? e)));
  }, []);

  const ready = (all ?? []).filter((d) => d.status === "ready");
  const shown = ready.filter((d) => `${d.name} ${d.id}`.toLowerCase().includes(filter.trim().toLowerCase()));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="New wrangle" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>New wrangle</h3>
          <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <p className="muted small">Choose the data set to clean or reshape. Its source is not changed.</p>
        <input aria-label="Filter data sets" placeholder="Filter by name" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
        <ul className="wrangle-pick" aria-label="Data sets">
          {!all && !error && <li className="muted small">Loading…</li>}
          {shown.map((d) => (
            <li key={d.id}>
              <Link to={`/datasets/${encodeURIComponent(d.id)}/wrangle`} state={{ from: "wrangles" }} title={d.id}>{d.name}</Link>
              <span className="muted">{d.id.split(".").slice(-2).join(".")}</span>
            </li>
          ))}
          {all && !shown.length && <li className="muted small">{ready.length ? "No data sets match." : "Add a data set to the Library first."}</li>}
        </ul>
        {error && <p className="error small">{error}</p>}
      </div>
    </div>
  );
}
