import { useState } from "react";
import { Link } from "react-router-dom";
import { plural, TransformRun } from "../api";
import Icon from "../components/Icon";
import ScheduleBox from "./ScheduleBox";

const when = (iso: string) => new Date(iso).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });

/** The state of a run in words, with a link to the result. */
export function RunState({ run }: { run: TransformRun }) {
  return (
    <span className={`run-state ${run.state}`} role="status">
      {run.state === "starting" && "Starting…"}
      {run.state === "running" && "Running…"}
      {run.state === "succeeded" && <>Published. <Link to={`/datasets/${encodeURIComponent(run.target_table)}/analyze`}>Open {run.name}</Link></>}
      {run.state === "failed" && <>Failed: {run.error}</>}
      {run.state === "cancelled" && "Cancelled"}
    </span>
  );
}

/** Runs the steps on the full source table and adds the result to the Library. */
export default function PublishPanel({ steps, rows, suggestedName, runs, busy, onPublish, onRun, onClose }: {
  steps: number;
  rows: number | null;
  suggestedName: string;
  runs: TransformRun[];
  busy: boolean;
  onPublish: (name: string, description: string) => void;
  onRun: (run: TransformRun) => void;
  onClose: () => void;
}) {
  const latest = runs[0] as TransformRun | undefined;
  const [name, setName] = useState(latest?.name ?? suggestedName);
  const [description, setDescription] = useState(latest?.description ?? "");
  const [file, setFile] = useState(false);
  const going = latest?.state === "starting" || latest?.state === "running";
  const again = runs.some((r) => r.name === name.trim());
  return (
    <section className="publish" aria-label="Publish data set">
      <div className="editor-head"><h2>Publish data set</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={17} /></button></div>
      <div className="publish-body">
        <p className="muted">Runs {steps === 1 ? "the step" : `all ${steps} steps`} on {rows === null ? "the full source table" : `all ${plural(rows, "row")} of the source`} and adds the result to your Library. The source is not changed.</p>
        <form className="publish-form" onSubmit={(e) => { e.preventDefault(); onPublish(name.trim(), description.trim()); }}>
          <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} /></label>
          <label className="field">Description<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></label>
          <div className="row-actions">
            <button className="btn primary" disabled={busy || going || !steps || !name.trim()}><Icon name="upload" size={16} />{again ? "Publish again" : "Publish"}</button>
            {!steps && <span className="muted small">Add a step first.</span>}
            {again && <span className="muted small">Replaces the data in {name.trim()}.</span>}
          </div>
        </form>
        {latest && (
          <div className="publish-runs">
            <div className="publish-line">
              <Icon name={latest.state === "succeeded" ? "check" : latest.state === "failed" ? "close" : "clock"} size={16} />
              <RunState run={latest} />
              <span className="muted small">{when(latest.created_at)}</span>
            </div>
            <div className="publish-line">
              <Icon name="code" size={16} />
              <span>Dataform file <code>{latest.sqlx_path}</code></span>
              <button type="button" className="link small" aria-expanded={file} onClick={() => setFile(!file)}>{file ? "Hide file" : "Show file"}</button>
            </div>
            {file && <pre className="sql-box">{latest.sqlx}</pre>}
            {runs.some((r) => r.state === "succeeded" && r.target_table === latest.target_table) && (
              <ScheduleBox table={latest.target_table} onRun={onRun} />
            )}
            {runs.length > 1 && <p className="muted small">{plural(runs.length - 1, "earlier run")}</p>}
          </div>
        )}
      </div>
    </section>
  );
}
