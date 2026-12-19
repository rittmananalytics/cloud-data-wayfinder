import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Project } from "../api";
import Icon from "../components/Icon";

function ago(iso: string): string {
  const mins = Math.round((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h ago`;
  return new Date(iso).toLocaleDateString();
}

export default function ProjectList({ projects, onChanged, onNew }: { projects: Project[] | null; onChanged: () => void; onNew: () => void }) {
  const [error, setError] = useState("");
  useEffect(() => setError(""), [projects]);

  async function remove(p: Project) {
    if (!window.confirm(`Delete the project "${p.name}" and its ${p.page_count ?? 0} pages? The data sets stay in the catalog.`)) return;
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
      <div className="empty">
        <p>No projects yet. A project holds Discover pages built from one or more data sets.</p>
        <button className="btn primary" onClick={onNew}>Create a project</button>
      </div>
    );
  }
  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card-grid project-grid">
        {projects.map((p) => (
          <article key={p.id} className="card project-card">
            <Link to={`/projects/${p.id}`} className="card-link"><h3 title={p.name}>{p.name}</h3></Link>
            <p className="desc">{p.description || p.datasets.map((d) => d.name).join(", ") || "No data sets yet"}</p>
            <p className="meta"><Icon name="layout" size={14} /> {p.page_count ?? 0} {p.page_count === 1 ? "page" : "pages"} · {p.datasets.length} {p.datasets.length === 1 ? "data set" : "data sets"}</p>
            <p className="meta">Updated {ago(p.updated_at)} · {p.views} views</p>
            <div className="card-foot">
              <Link to={`/projects/${p.id}`} className="link">Open</Link>
              <button className="link danger" onClick={() => remove(p)}>Delete</button>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
