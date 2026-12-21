import { ReactNode, useMemo, useState } from "react";
import { kindIcon } from "../analyze/format";
import Icon from "./Icon";

export interface ColumnChoice { name: string; kind: string }

/** Columns to choose one from, with a search box when there are more than a few. */
export default function ColumnList<T extends ColumnChoice>({ columns, onChoose, chosen, label = "Columns", end, empty = "No columns match." }: {
  columns: T[];
  onChoose: (column: T) => void;
  chosen?: string | null;
  label?: string;
  end?: (column: T) => ReactNode;
  empty?: string;
}) {
  const [q, setQ] = useState("");
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    return t ? columns.filter((c) => c.name.toLowerCase().includes(t)) : columns;
  }, [columns, q]);
  return (
    <div className="column-list">
      {columns.length > 7 && (
        <label className="field-box">
          <Icon name="search" size={15} />
          <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a column" aria-label="Find a column"
            onKeyDown={(e) => { if (e.key === "Enter" && shown[0]) { e.preventDefault(); onChoose(shown[0]); } }} />
        </label>
      )}
      <ul aria-label={label}>
        {shown.map((c) => (
          <li key={c.name}>
            <button type="button" className={`menu-item${c.name === chosen ? " chosen" : ""}`} aria-pressed={chosen === undefined ? undefined : c.name === chosen}
              onClick={() => onChoose(c)}>
              <Icon name={kindIcon(c.kind)} size={15} />
              <span className="column-list-name">{c.name}</span>
              {(end || c.name === chosen) && <span className="end">{c.name === chosen ? <Icon name="check" size={15} /> : end?.(c)}</span>}
            </button>
          </li>
        ))}
      </ul>
      {!shown.length && <p className="muted small column-list-empty">{empty}</p>}
    </div>
  );
}
