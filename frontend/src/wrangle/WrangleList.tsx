import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, WrangleSummary } from "../api";
import Icon from "../components/Icon";
import { ago } from "../components/dates";
import ScheduleBox from "./ScheduleBox";

const POLL_MS = 4000;
const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STATE_WORDS = { starting: "starting", running: "running", succeeded: "done", failed: "failed", cancelled: "cancelled" };
const going = (w: WrangleSummary) => w.last_run?.state === "running" || w.last_run?.state === "starting";

export default function WrangleList({ wrangles, onChanged, onNew, columns }: {
  wrangles: WrangleSummary[] | null; onChanged: () => void; onNew: () => void; columns: number;
}) {
  const [error, setError] = useState("");
  const [starting, setStarting] = useState("");
  const [scheduling, setScheduling] = useState<WrangleSummary | null>(null);

  // Checking a run is what records its result, so check each one that is going, then read the list again.
  useEffect(() => {
    const runs = (wrangles ?? []).filter(going);
    if (!runs.length) return;
    const t = window.setTimeout(async () => {
      await Promise.all(runs.map((w) => api.transformRun(w.last_run!.id).catch(() => undefined)));
      onChanged();
    }, POLL_MS);
    return () => window.clearTimeout(t);
  }, [wrangles, onChanged]);

  async function refresh(w: WrangleSummary) {
    setStarting(w.table);
    setError("");
    try {
      await api.refreshNow(w.table);
      onChanged();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setStarting("");
    }
  }

  if (!wrangles) return <p className="muted">Loading…</p>;
  if (!wrangles.length) {
    return (
      <div className="empty">
        <p>No wrangles yet. A wrangle is the list of steps that cleans and reshapes a data set.</p>
        <button className="btn primary" onClick={onNew}>Start a wrangle</button>
      </div>
    );
  }
  return (
    <>
      {error && <p className="error">{error}</p>}
      <div className="card-grid project-grid" role="list" aria-label="Wrangles" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
        {wrangles.map((w) => {
          const to = `/datasets/${encodeURIComponent(w.source.id)}/wrangle`;
          const title = <h3 title={w.name}>{w.name}</h3>;
          return (
            <article key={w.table || w.source.id} role="listitem" className="card project-card">
              {w.source.in_library ? <Link to={to} state={{ from: "wrangles" }} className="card-link">{title}</Link> : title}
              <p className="desc">{w.description}</p>
              <p className="meta">
                <Icon name="recipe" size={14} />
                <span className="meta-text" title={w.source.id}>
                  {w.steps} {w.steps === 1 ? "step" : "steps"} on {w.source.name}{w.source.in_library ? "" : " (not in the Library)"}
                </span>
              </p>
              {w.table ? (
                <p className="meta"><Icon name="clock" size={14} /> <span className="meta-text" title={w.schedule}>{w.schedule || "Not scheduled"}</span></p>
              ) : <p className="meta">Not published yet</p>}
              {w.flows.length > 0 && (
                <p className="meta">
                  <Icon name="flow" size={14} />
                  <span className="meta-text">
                    {w.flows.map((f, i) => <span key={f.id}>{i > 0 && ", "}<Link to={`/flows/${f.id}`}>{f.name}</Link></span>)}
                  </span>
                </p>
              )}
              {w.last_run && (
                <p className="meta" title={w.last_run.error || undefined}>
                  <span>Last run <span className={`flow-word ${going(w) ? "running" : w.last_run.state}`}>{STATE_WORDS[w.last_run.state]}</span> · {ago(w.last_run.created_at)}</span>
                </p>
              )}
              <div className="card-foot">
                {w.source.in_library ? <Link to={to} state={{ from: "wrangles" }} className="link">Open</Link> : <span />}
                {w.table && (
                  <>
                    <button className="link" disabled={going(w) || starting === w.table} onClick={() => refresh(w)}>Refresh now</button>
                    <button className="link" onClick={() => setScheduling(w)}>Schedule</button>
                    <Link to={`/?ds=${encodeURIComponent(w.table)}`} className="link">Data set</Link>
                  </>
                )}
              </div>
            </article>
          );
        })}
      </div>
      {scheduling && (
        <div className="modal-backdrop" onClick={() => { setScheduling(null); onChanged(); }}>
          <div className="modal" role="dialog" aria-label={`Schedule ${scheduling.name}`} onClick={(e) => e.stopPropagation()}>
            <div className="modal-head">
              <h3>{scheduling.name}</h3>
              <button className="icon-btn" onClick={() => { setScheduling(null); onChanged(); }} aria-label="Close"><Icon name="close" /></button>
            </div>
            <ScheduleBox table={scheduling.table} onRun={() => { setScheduling(null); onChanged(); }} />
          </div>
        </div>
      )}
    </>
  );
}
