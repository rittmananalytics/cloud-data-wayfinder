import { useEffect, useState } from "react";
import { api, RefreshSchedule, ScheduleTimes, TransformRun } from "../api";
import ScheduleForm, { when } from "../components/ScheduleForm";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Refresh schedule for a data set created in Transform. Each refresh reruns the latest SQLX. */
export default function ScheduleBox({ table, onRun }: { table: string; onRun: (run: TransformRun) => void }) {
  const [schedule, setSchedule] = useState<RefreshSchedule | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  useEffect(() => {
    let live = true;
    setSchedule(null);
    setEditing(false);
    setMessage("");
    api.schedule(table).then((r) => live && setSchedule(r.schedule)).catch(() => undefined);
    return () => { live = false; };
  }, [table]);

  function edit() {
    setMessage("");
    setEditing(true);
  }

  async function save(times: ScheduleTimes | null) {
    setBusy(true);
    setMessage("");
    try {
      if (!times) {
        await api.deleteSchedule(table);
        setSchedule(null);
      } else {
        const r = await api.saveSchedule({ table, ...times });
        setSchedule(r.schedule);
        if (r.warning) setMessage(r.warning);
      }
      setEditing(false);
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function runNow() {
    setBusy(true);
    setMessage("");
    try {
      onRun(await api.refreshNow(table));
    } catch (e) {
      setMessage(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="schedule-box" aria-label="Refresh schedule">
      <h4>Refresh schedule</h4>
      {!editing && (
        <>
          {schedule ? (
            <>
              <p className="schedule-summary">{schedule.summary}</p>
              <p className="muted small">Next refresh: {when(schedule.next_run_at)}</p>
              {schedule.last_started_at && (
                <p className={`muted small schedule-last ${schedule.last_state}`}>
                  Last refresh: {when(schedule.last_started_at)}, {schedule.last_state || "started"}
                  {schedule.last_state === "failed" && schedule.last_error ? `: ${schedule.last_error}` : ""}
                </p>
              )}
            </>
          ) : <p className="muted small">Not scheduled. Refreshing reruns the latest SQLX on the full source table.</p>}
          <div className="editor-buttons">
            <button className="btn small" onClick={edit} disabled={busy}>{schedule ? "Change" : "Schedule refresh…"}</button>
            <button className="btn small" onClick={runNow} disabled={busy}>Refresh now</button>
          </div>
        </>
      )}
      {editing && <ScheduleForm current={schedule} busy={busy} onSave={save} onCancel={() => setEditing(false)} />}
      {message && <p className="muted small schedule-message" role="status">{message}</p>}
    </div>
  );
}
