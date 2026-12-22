import { useCallback, useEffect, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import { api, Flow, ScheduleTimes } from "../api";
import { ago, took } from "../components/dates";
import Icon from "../components/Icon";
import MainTabs, { useTabCounts } from "../components/MainTabs";
import ScheduleForm, { when } from "../components/ScheduleForm";
import AddWranglesDialog from "../flows/AddWranglesDialog";
import Diagram from "../flows/Diagram";
import StepPanel from "../flows/StepPanel";
import { errorText, RUN_WORDS } from "../flows/words";

/** Text that turns into a box when clicked. */
function Editable({ value, label, placeholder, className, max, onSave }: {
  value: string; label: string; placeholder?: string; className: string; max: number; onSave: (v: string) => void;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  if (draft === null) {
    return <button className={`flow-edit ${className}${value ? "" : " muted"}`} title={`Change the ${label.toLowerCase()}`}
      onClick={() => setDraft(value)}>{value || placeholder}</button>;
  }
  const done = () => {
    setDraft(null);
    if (draft.trim() !== value && (draft.trim() || placeholder)) onSave(draft.trim());
  };
  return <input className={`flow-edit-box ${className}`} aria-label={label} value={draft} maxLength={max} autoFocus
    onChange={(e) => setDraft(e.target.value)} onBlur={done}
    onKeyDown={(e) => { if (e.key === "Enter") done(); if (e.key === "Escape") setDraft(null); }} />;
}

export default function FlowPage() {
  const id = Number(useParams().id);
  const navigate = useNavigate();
  const counts = useTabCounts();
  const [flow, setFlow] = useState<Flow | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [menu, setMenu] = useState(false);
  const [selected, setSelected] = useState<string | null>(null);
  const [shownRun, setShownRun] = useState<number | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  // Counts changes, so an answer to an older request does not replace a newer flow.
  const changes = useRef(0);

  const load = useCallback(() => {
    const at = changes.current;
    return api.flow(id).then((f) => { if (at === changes.current) setFlow(f); });
  }, [id]);

  useEffect(() => {
    setFlow(null);
    load().catch((e) => setError(errorText(e)));
  }, [load]);

  const running = flow?.runs[0]?.state === "running";
  useEffect(() => {
    if (!running) return;
    // Look again, and keep looking if the server does not answer once.
    const t = window.setInterval(() => { load().catch(() => undefined); }, 2000);
    return () => window.clearInterval(t);
  }, [running, load]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => { if (!menuRef.current?.contains(e.target as Node)) setMenu(false); };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  async function change(fn: () => Promise<Flow>, after?: () => void) {
    setBusy(true);
    setError("");
    changes.current++;
    try {
      const f = await fn();
      changes.current++;
      setFlow(f);
      if (f.warning) setError(f.warning);
      after?.();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  /** Shows the new order at once. A refused change is put back. */
  function setAfter(table: string, after: string[]) {
    const was = flow!;
    setFlow({ ...was, steps: was.steps.map((s) => (s.table === table ? { ...s, after } : s)) });
    return change(() => api.setFlowOrder(id, table, after).catch((e) => { setFlow(was); throw e; }));
  }

  async function remove() {
    if (!flow || !window.confirm(`Delete the flow "${flow.name}"? Its wrangles and data sets stay.`)) return;
    try {
      await api.deleteFlow(id);
      navigate("/flows");
    } catch (e) {
      setError(errorText(e));
    }
  }

  const tabs = <MainTabs active="flows" counts={counts} />;
  if (!flow) return <div className="flow-page">{tabs}<p className={error ? "error" : "muted"}>{error || "Loading…"}</p></div>;

  const run = flow.runs.find((r) => r.id === shownRun) ?? flow.runs[0] ?? null;
  const step = flow.steps.find((s) => s.table === selected);
  const schedule = (times: ScheduleTimes | null) =>
    change(() => (times ? api.scheduleFlow(id, times) : api.unscheduleFlow(id)), () => setScheduling(false));

  return (
    <div className="flow-page">
      {tabs}
      <div className="flow-head">
        <Icon name="flow" size={26} />
        <h1><Editable value={flow.name} label="Name" className="flow-title" max={200} onSave={(name) => change(() => api.updateFlow(id, { name }))} /></h1>
        <button className="btn" onClick={() => setAdding(true)}><Icon name="plus" size={14} /> Add wrangles</button>
        <button className="btn" disabled={!flow.steps.length} aria-expanded={scheduling} onClick={() => setScheduling(!scheduling)}>
          <Icon name="clock" size={14} /> Schedule
        </button>
        {running ? (
          <button className="btn" disabled={busy || flow.runs[0].stopping} title="Wrangles that are running finish. No more start."
            onClick={() => change(() => api.stopFlow(id))}><Icon name="stop" size={14} /> {flow.runs[0].stopping ? "Stopping…" : "Stop"}</button>
        ) : (
          <button className="btn primary" disabled={busy || !flow.steps.length}
            onClick={() => { setShownRun(null); change(() => api.runFlow(id)); }}><Icon name="play" size={14} /> Run now</button>
        )}
        <div className="flow-more" ref={menuRef}>
          <button className="btn" aria-label="More" aria-expanded={menu} onClick={() => setMenu(!menu)}><Icon name="more" size={16} /></button>
          {menu && (
            <div className="menu" role="menu">
              <button role="menuitem" className="menu-item" onClick={() => { setMenu(false); remove(); }}>Delete flow</button>
            </div>
          )}
        </div>
      </div>
      <Editable value={flow.description} label="Description" placeholder="Add a description…" className="flow-desc" max={2000}
        onSave={(description) => change(() => api.updateFlow(id, { description }))} />
      <p className="flow-when muted small">
        <Icon name="clock" size={13} /> {flow.schedule ? `${flow.schedule.summary}. Next run: ${when(flow.schedule.next_run_at)}` : "Not scheduled"}
      </p>
      {scheduling && (
        <section className="flow-schedule" aria-label="Flow schedule">
          <ScheduleForm current={flow.schedule} busy={busy} onSave={schedule} onCancel={() => setScheduling(false)} />
        </section>
      )}
      {error && <p className="error" role="alert">{error}</p>}

      {!flow.steps.length ? (
        <div className="empty">
          <p>This flow is empty. Add the published wrangles it runs.</p>
          <button className="btn primary" onClick={() => setAdding(true)}>Add wrangles</button>
        </div>
      ) : (
        <div className="flow-body">
          <Diagram steps={flow.steps} run={run} selected={selected} onSelect={setSelected}
            onLink={(from, to) => setAfter(to, [...flow.steps.find((s) => s.table === to)!.after, from])} />
          {step && (
            <StepPanel step={step} steps={flow.steps} run={run} busy={busy} onClose={() => setSelected(null)}
              onAfter={(after) => setAfter(step.table, after)}
              onRemove={() => change(() => api.removeFlowStep(id, step.table), () => setSelected(null))} />
          )}
        </div>
      )}

      {flow.runs.length > 0 && (
        <section className="flow-runs">
          <h2>Runs</h2>
          <table className="flow-runs-table" aria-label="Runs">
            <thead><tr><th>Started</th><th>By</th><th>Result</th><th>Took</th><th>Notes</th></tr></thead>
            <tbody>
              {flow.runs.map((r) => (
                <tr key={r.id} className={r.id === run?.id ? "shown" : ""}>
                  <td><button className="link" title="Show this run in the diagram" onClick={() => setShownRun(r.id)}>{ago(r.started_at)}</button></td>
                  <td>{r.started_by === "schedule" ? "Schedule" : "You"}</td>
                  <td><span className={`flow-word ${r.state}`}>{RUN_WORDS[r.state]}</span></td>
                  <td>{took(r.started_at, r.finished_at)}</td>
                  <td className="muted">{r.error}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}
      {adding && <AddWranglesDialog flow={flow} onClose={() => setAdding(false)} onAdded={(f) => { changes.current++; setFlow(f); setAdding(false); }} />}
    </div>
  );
}
