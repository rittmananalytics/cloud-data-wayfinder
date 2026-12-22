import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, FlowSummary } from "../api";
import Icon from "../components/Icon";
import { ago } from "../components/dates";
import { errorText, RUN_WORDS } from "./words";

export default function FlowList({ flows, onChanged, onNew, columns }: {
  flows: FlowSummary[] | null; onChanged: () => void; onNew: () => void; columns: number;
}) {
  const [error, setError] = useState("");
  useEffect(() => setError(""), [flows]);

  async function remove(f: FlowSummary) {
    if (!window.confirm(`Delete the flow "${f.name}"? Its wrangles and data sets stay.`)) return;
    try {
      await api.deleteFlow(f.id);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    }
  }

  if (!flows) return <p className="muted">Loading…</p>;
  if (!flows.length) {
    return (
      <div className="empty">
        <p>No flows yet. A flow runs your published wrangles in order, now or on a schedule.</p>
        <button className="btn primary" onClick={onNew}>Create a flow</button>
      </div>
    );
  }
  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card-grid project-grid" role="list" aria-label="Flows" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {flows.map((f) => (
          <article key={f.id} role="listitem" className="card project-card">
            <Link to={`/flows/${f.id}`} className="card-link"><h3 title={f.name}>{f.name}</h3></Link>
            <p className="desc">{f.description}</p>
            <p className="meta"><Icon name="flow" size={14} /> {f.steps} {f.steps === 1 ? "wrangle" : "wrangles"}</p>
            <p className="meta"><Icon name="clock" size={14} /> <span className="meta-text">{f.schedule?.summary ?? "Not scheduled"}</span></p>
            <p className="meta">
              {f.last_run ? <>Last run <span className={`flow-word ${f.last_run.state}`}>{RUN_WORDS[f.last_run.state].toLowerCase()}</span> · {ago(f.last_run.started_at)}</> : "Not run yet"}
            </p>
            <div className="card-foot">
              <Link to={`/flows/${f.id}`} className="link">Open</Link>
              <button className="link danger" onClick={() => remove(f)}>Delete</button>
            </div>
          </article>
        ))}
      </div>
    </>
  );
}
