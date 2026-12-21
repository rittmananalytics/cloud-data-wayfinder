import { useEffect, useState } from "react";
import { api, RefreshSchedule, TransformRun } from "../api";
import Icon from "../components/Icon";

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
type Frequency = "off" | "hourly" | "daily" | "weekly";

function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** Refresh schedule for a published data set. Each refresh runs the latest published steps again. */
export default function ScheduleBox({ table, onRun }: { table: string; onRun: (run: TransformRun) => void }) {
  const [schedule, setSchedule] = useState<RefreshSchedule | null>(null);
  const [editing, setEditing] = useState(false);
  const [frequency, setFrequency] = useState<Frequency>("daily");
  const [time, setTime] = useState("06:00");
  const [minute, setMinute] = useState(0);
  const [weekday, setWeekday] = useState(0);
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
    if (schedule) {
      setFrequency(schedule.frequency);
      setTime(`${pad(schedule.hour)}:${pad(schedule.minute)}`);
      setMinute(schedule.minute);
      setWeekday(schedule.weekday);
    }
    setMessage("");
    setEditing(true);
  }

  async function save() {
    setBusy(true);
    setMessage("");
    try {
      if (frequency === "off") {
        await api.deleteSchedule(table);
        setSchedule(null);
      } else {
        const [h, m] = time.split(":").map(Number);
        const r = await api.saveSchedule({
          table, frequency, weekday,
          hour: frequency === "hourly" ? 0 : h || 0,
          minute: frequency === "hourly" ? minute : m || 0,
          timezone: localZone(),
        });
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
    <section className="schedule-box" aria-label="Refresh schedule">
      <div className="schedule-row">
        <Icon name="calendar" size={16} />
        <div className="schedule-text">
          <strong className="schedule-summary">{schedule ? schedule.summary : "Not scheduled"}</strong>
          {schedule
            ? <span className="muted small">Next refresh: {when(schedule.next_run_at)}</span>
            : <span className="muted small">A refresh runs the latest published steps on the full source table again.</span>}
          {schedule?.last_started_at && (
            <span className={`small ${schedule.last_state === "failed" ? "error" : "muted"}`}>
              Last refresh: {when(schedule.last_started_at)}, {schedule.last_state || "started"}
              {schedule.last_state === "failed" && schedule.last_error ? `: ${schedule.last_error}` : ""}
            </span>
          )}
        </div>
        {!editing && (
          <>
            <button type="button" className="btn small" onClick={edit} disabled={busy}>{schedule ? "Change" : "Schedule refresh"}</button>
            <button type="button" className="btn small" onClick={runNow} disabled={busy}><Icon name="refresh" size={14} />Refresh now</button>
          </>
        )}
      </div>
      {editing && (
        <div className="schedule-form">
          <label className="field">Repeat
            <select value={frequency} onChange={(e) => setFrequency(e.target.value as Frequency)}>
              {schedule && <option value="off">Off</option>}
              <option value="hourly">Every hour</option>
              <option value="daily">Every day</option>
              <option value="weekly">Every week</option>
            </select>
          </label>
          {frequency === "weekly" && (
            <label className="field">Day
              <select value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
                {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
              </select>
            </label>
          )}
          {(frequency === "daily" || frequency === "weekly") && (
            <label className="field">Time<input type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
          )}
          {frequency === "hourly" && (
            <label className="field">Minutes past the hour
              <input type="number" min={0} max={59} value={minute}
                onChange={(e) => setMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))} />
            </label>
          )}
          <button type="button" className="btn small primary" onClick={save} disabled={busy}>Save</button>
          <button type="button" className="btn small ghost" onClick={() => setEditing(false)} disabled={busy}>Cancel</button>
          {frequency !== "off" && frequency !== "hourly" && <span className="muted small">Time zone: {localZone()}</span>}
        </div>
      )}
      {message && <p className="muted small" role="status">{message}</p>}
    </section>
  );
}
