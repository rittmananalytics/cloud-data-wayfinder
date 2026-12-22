import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Project, SharedProject } from "../api";
import { useSession } from "../auth/session";
import Icon from "../components/Icon";

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function DashboardList({ projects, onChanged, onNew, columns }: {
  projects: Project[] | null; onChanged: () => void; onNew: () => void;
  /** Cards per row, as on the data sets tab. Without it the grid fits as many as there is room for. */
  columns?: number;
}) {
  const gridStyle = columns ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` } : undefined;
  const [error, setError] = useState("");
  const [shared, setShared] = useState<SharedProject[]>([]);
  const session = useSession();
  useEffect(() => setError(""), [projects]);
  useEffect(() => {
    if (session.auth === "google") api.sharedWithMe().then(setShared).catch(() => {});
  }, [session.auth]);

  const sharedList = shared.length > 0 && (
    <section className="shared-projects" aria-label="Shared with me">
      <h2 className="section-title">Shared with me</h2>
      <div className="card-grid project-grid" style={gridStyle}>
        {shared.map((p) => (
          <article key={p.share_id} className="card project-card">
            <Link to={`/shared/${p.share_id}`} className="card-link"><h3 title={p.name}>{p.name}</h3></Link>
            <p className="desc">{p.description || `Shared by ${p.owner_name || p.owner_email}`}</p>
            <p className="meta"><Icon name="users" size={14} /> {p.owner_name || p.owner_email} · {p.role === "edit" ? "can edit" : "view only"}</p>
            <p className="meta"><Icon name="layout" size={14} /> {p.page_count} {p.page_count === 1 ? "page" : "pages"} · {p.dataset_count} {p.dataset_count === 1 ? "data set" : "data sets"} · updated {ago(p.updated_at)}</p>
            <div className="card-foot"><Link to={`/shared/${p.share_id}`} className="link">Open</Link></div>
          </article>
        ))}
      </div>
    </section>
  );

  async function remove(p: Project) {
    if (!window.confirm(`Delete the dashboard "${p.name}" and its ${p.page_count ?? 0} pages? The data sets stay in the Library.`)) return;
    try {
      await api.deleteProject(p.id);
      onChanged();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    }
  }

  if (!projects) return <p className="muted">Loading…</p>;
  if (!projects.length) {
    return (
      <>
        <div className="empty">
          <p>No dashboards yet. A dashboard holds pages built from one or more data sets.</p>
          <button className="btn primary" onClick={onNew}>Create a dashboard</button>
        </div>
        {sharedList}
      </>
    );
  }
  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card-grid project-grid" style={gridStyle}>
        {projects.map((p) => (
          <article key={p.id} className="card project-card">
            <Link to={`/dashboards/${p.id}`} className="card-link"><h3 title={p.name}>{p.name}</h3></Link>
            <p className="desc">{p.description || p.datasets.map((d) => d.name).join(", ") || "No data sets yet"}</p>
            <p className="meta"><Icon name="layout" size={14} /> {p.page_count ?? 0} {p.page_count === 1 ? "page" : "pages"} · {p.datasets.length} {p.datasets.length === 1 ? "data set" : "data sets"}</p>
            <p className="meta">Updated {ago(p.updated_at)} · {p.views} views</p>
            <div className="card-foot">
              <Link to={`/dashboards/${p.id}`} className="link">Open</Link>
              <button className="link danger" onClick={() => remove(p)}>Delete</button>
            </div>
          </article>
        ))}
      </div>
      {sharedList}
    </>
  );
}
