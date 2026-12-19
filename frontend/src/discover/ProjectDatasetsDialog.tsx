import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Dataset, Project } from "../api";
import Icon from "../components/Icon";
import { formatCount } from "../api";

/** Lists a project's data sets, with links to Explore and Transform, and adds or removes them. */
export default function ProjectDatasetsDialog({ project, onClose, onChanged }: {
  project: Project; onClose: () => void; onChanged: (p: Project) => void;
}) {
  const [all, setAll] = useState<Dataset[]>([]);
  const [pick, setPick] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.search({ sort: "name" }).then((r) => setAll(r.items.filter((d) => d.status === "ready"))).catch((e) => setError(String(e.message ?? e)));
  }, []);

  async function run(fn: () => Promise<Project>) {
    setBusy(true);
    setError("");
    try {
      onChanged(await fn());
      setPick("");
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setBusy(false);
    }
  }

  const available = all.filter((d) => !project.dataset_ids.includes(d.id));
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" role="dialog" aria-label="Project data sets" onClick={(e) => e.stopPropagation()}>
        <div className="modal-head">
          <h3>Data sets in {project.name}</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <ul className="project-ds-list">
          {project.datasets.map((d) => (
            <li key={d.id}>
              <div>
                <strong>{d.name}</strong>
                <span className="muted small"> {d.id} · {formatCount(d.num_rows)} records{d.status !== "ready" ? ` · ${d.status}` : ""}</span>
              </div>
              <span className="project-ds-actions">
                <Link to={`/datasets/${encodeURIComponent(d.id)}/explore`} className="small">Explore</Link>
                <Link to={`/datasets/${encodeURIComponent(d.id)}/transform`} className="small">Transform</Link>
                <button className="link danger small" disabled={busy} onClick={() => run(() => api.removeProjectDataset(project.id, d.id))}>Remove</button>
              </span>
            </li>
          ))}
          {!project.datasets.length && <li className="muted">No data sets yet.</li>}
        </ul>
        <div className="row">
          <select value={pick} onChange={(e) => setPick(e.target.value)} aria-label="Data set to add">
            <option value="">Add a data set…</option>
            {available.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.id})</option>)}
          </select>
          <button className="btn primary" disabled={!pick || busy} onClick={() => run(() => api.addProjectDataset(project.id, pick))}>Add</button>
        </div>
        {error && <p className="error small">{error}</p>}
        <p className="muted small">Each component on a page uses one data set. Refinements apply to the components that share its data set.</p>
      </div>
    </div>
  );
}
