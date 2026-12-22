import { Link } from "react-router-dom";
import { FlowRunDetail, FlowStep } from "../api";
import Icon from "../components/Icon";
import { took } from "../components/dates";
import { earlier } from "./layout";
import { STEP_WORDS } from "./words";

/** One wrangle in a flow: what it reads, what it starts after, and how it went. */
export default function StepPanel({ step, steps, run, busy, onAfter, onRemove, onClose }: {
  step: FlowStep;
  steps: FlowStep[];
  run: FlowRunDetail | null;
  busy: boolean;
  onAfter: (after: string[]) => void;
  onRemove: () => void;
  onClose: () => void;
}) {
  const others = steps.filter((s) => s.table !== step.table);
  // A step that already comes after this one cannot also come before it.
  const free = others.filter((s) => !earlier(steps, s.table).has(step.table));
  const now = run?.steps.find((s) => s.table === step.table);
  const name = (t: string) => steps.find((s) => s.table === t)?.name ?? t;
  return (
    <aside className="flow-panel" aria-label={`Details of ${step.name}`}>
      <div className="flow-panel-head">
        <h3 title={step.table}>{step.name}</h3>
        <button className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" size={16} /></button>
      </div>
      {now && (
        <p className={`flow-word ${now.state}`}>
          {STEP_WORDS[now.state]}{now.started_at && (now.finished_at || now.state === "running") ? `, ${took(now.started_at, now.finished_at)}` : ""}
        </p>
      )}
      {now?.error && <p className="error small flow-error">{now.error}</p>}
      {!step.in_library && <p className="muted small">Its data set is not in the Library. The next run adds it again.</p>}
      <h4>Reads</h4>
      <ul className="flow-reads">
        {step.inputs.map((i) => <li key={i.table} title={i.table}><Icon name={i.step ? "table" : "database"} size={14} /> {i.name}</li>)}
      </ul>
      <h4>Starts after</h4>
      {!others.length && <p className="muted small">This is the only wrangle in the flow.</p>}
      {others.length > 0 && (
        <div role="group" aria-label="Starts after">
          {others.map((s) => {
            const can = free.includes(s);
            return (
              <label key={s.table} className={`check${can ? "" : " muted"}`} title={can ? s.table : `${s.name} already starts after ${step.name}`}>
                <input type="checkbox" checked={step.after.includes(s.table)} disabled={busy || !can}
                  onChange={(e) => onAfter(e.target.checked ? [...step.after, s.table] : step.after.filter((t) => t !== s.table))} />
                {s.name}
              </label>
            );
          })}
          {free.length > 1 && step.after.length < free.length && (
            <button className="link" disabled={busy} onClick={() => onAfter(free.map((s) => s.table))}>
              {free.length === others.length ? "Wait for all others" : "Wait for all it can"}
            </button>
          )}
        </div>
      )}
      <p className="muted small">
        {step.after.length > 1 ? `Starts when all ${step.after.length} have finished.`
          : step.after.length ? `Starts when ${name(step.after[0])} has finished.` : "Starts as soon as the flow does."}
      </p>
      {step.not_waited_for.length > 0 && (
        <p className="flow-note small">
          It reads {step.not_waited_for.map(name).join(", ")}, but does not wait for it, so it can read old data.{" "}
          <button className="link" disabled={busy} onClick={() => onAfter([...step.after, ...step.not_waited_for])}>Wait for it</button>
        </p>
      )}
      <div className="flow-panel-actions">
        {step.data_set && <Link className="btn small" to={`/datasets/${encodeURIComponent(step.data_set)}/wrangle`}>Open in Wrangle</Link>}
        {step.in_library && <Link className="btn small" to={`/?ds=${encodeURIComponent(step.table)}`}>View data set</Link>}
        <button className="btn small danger" disabled={busy} onClick={onRemove}>Remove from flow</button>
      </div>
    </aside>
  );
}
