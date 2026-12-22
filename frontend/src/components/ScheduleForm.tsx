import { useState } from "react";
import { ScheduleTimes } from "../api";

const WEEKDAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

export function localZone(): string {
  try {
    return Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
  } catch {
    return "UTC";
  }
}

export function when(iso: string | null): string {
  if (!iso) return "";
  return new Date(iso).toLocaleString(undefined, { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

const pad = (n: number) => String(n).padStart(2, "0");

/** How often something repeats, and when. Saving with "Off" gives null. */
export default function ScheduleForm({ current, busy, onSave, onCancel }: {
  current: ScheduleTimes | null;
  busy: boolean;
  onSave: (s: ScheduleTimes | null) => void;
  onCancel: () => void;
}) {
  const [frequency, setFrequency] = useState<ScheduleTimes["frequency"] | "off">(current?.frequency ?? "daily");
  const [time, setTime] = useState(current ? `${pad(current.hour)}:${pad(current.minute)}` : "06:00");
  const [minute, setMinute] = useState(current?.minute ?? 0);
  const [weekday, setWeekday] = useState(current?.weekday ?? 0);

  function save() {
    if (frequency === "off") return onSave(null);
    const [h, m] = time.split(":").map(Number);
    onSave({
      frequency, weekday,
      hour: frequency === "hourly" ? 0 : h || 0,
      minute: frequency === "hourly" ? minute : m || 0,
      timezone: localZone(),
    });
  }

  return (
    <div className="form-rows">
      <label>Repeat
        <select aria-label="Repeat" value={frequency} onChange={(e) => setFrequency(e.target.value as ScheduleTimes["frequency"] | "off")}>
          {current && <option value="off">Off</option>}
          <option value="hourly">Every hour</option>
          <option value="daily">Every day</option>
          <option value="weekly">Every week</option>
        </select>
      </label>
      {frequency === "weekly" && (
        <label>Day
          <select aria-label="Day" value={weekday} onChange={(e) => setWeekday(Number(e.target.value))}>
            {WEEKDAYS.map((d, i) => <option key={d} value={i}>{d}</option>)}
          </select>
        </label>
      )}
      {(frequency === "daily" || frequency === "weekly") && (
        <label>Time <input aria-label="Time" type="time" value={time} onChange={(e) => setTime(e.target.value)} /></label>
      )}
      {frequency === "hourly" && (
        <label>Minutes past the hour
          <input aria-label="Minutes past the hour" type="number" min={0} max={59} value={minute}
            onChange={(e) => setMinute(Math.max(0, Math.min(59, Number(e.target.value) || 0)))} />
        </label>
      )}
      {frequency !== "off" && frequency !== "hourly" && <p className="muted small">Time zone: {localZone()}</p>}
      <div className="editor-buttons">
        <button className="btn small" onClick={onCancel} disabled={busy}>Cancel</button>
        <button className="btn small primary" onClick={save} disabled={busy}>Save</button>
      </div>
    </div>
  );
}
