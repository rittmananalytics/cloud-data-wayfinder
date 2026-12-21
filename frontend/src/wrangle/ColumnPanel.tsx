import { ReactNode, useState } from "react";
import { plural, TransformColumn, TransformStep } from "../api";
import { KIND_LABELS, kindIcon, percent } from "../analyze/format";
import Icon from "../components/Icon";
import { MenuItem, Popover } from "../components/ui";
import { ShapeKind } from "./ShapeEditor";
import { EditorKind, TYPES, typeName } from "./StepEditor";

interface Item {
  label: string;
  icon: string;
  /** Adds a step at once. */
  step?: TransformStep;
  /** Opens a form for the step. */
  editor?: EditorKind | ShapeKind;
  /** Choices, each of which adds a step. */
  choices?: { label: string; step: TransformStep }[];
  note?: string;
}

const PREDICTABLE = new Set(["STRING", "BOOL", "BOOLEAN", "INT64", "INTEGER", "FLOAT64", "FLOAT", "NUMERIC", "BIGNUMERIC"]);

/** What can be done to a column, given its type. */
function actions(c: TransformColumn, bigquery: boolean): Item[] {
  const a = c.name;
  const k = c.kind;
  const day = c.bq_type === "DATE";
  const out: Item[] = [];
  if (k === "string") {
    out.push(
      { label: "Trim spaces", icon: "text", step: { kind: "trim", attribute: a } },
      { label: "Change case", icon: "text", choices: [["UPPER CASE", "upper"], ["lower case", "lower"], ["Title Case", "title"]].map(([label, mode]) => ({
        label, step: { kind: "case", attribute: a, params: { mode } } })) },
      { label: "Find and replace", icon: "search", editor: "replace" },
      { label: "Split and keep a part", icon: "swap", editor: "split" },
    );
  }
  if (k === "number") {
    out.push(
      { label: "Round", icon: "hash", choices: [0, 1, 2].map((d) => ({
        label: `${d} decimal place${d === 1 ? "" : "s"}`, step: { kind: "round", attribute: a, params: { digits: d } } })) },
      { label: "Group into bands", icon: "grid", editor: "bin" },
    );
  }
  if (k === "date") {
    const grains = ["HOUR", "DAY", "WEEK", "MONTH", "QUARTER", "YEAR"].slice(day ? 1 : 0);
    const parts = [["YEAR", "year"], ["QUARTER", "quarter"], ["MONTH", "month"], ["MONTH_NAME", "month_name"], ["DAY_NAME", "day_name"],
      ["DAYOFWEEK", "day_of_week"], ...(day ? [] : [["HOUR", "hour"]])];
    out.push(
      { label: "Start of the period", icon: "calendar", choices: grains.map((g) => ({
        label: `Start of the ${g.toLowerCase()}`, step: { kind: "date_trunc", attribute: a, params: { grain: g } } })) },
      { label: "Add a column for a part", icon: "plus", choices: parts.map(([part, suffix]) => ({
        label: suffix.replace(/_/g, " "), step: { kind: "date_part", attribute: a, params: { part }, new_attribute: `${a}_${suffix}` } })) },
      { label: "Write as text", icon: "text", editor: "convert" },
    );
  }
  if (["string", "boolean", "number"].includes(k)) out.push({ label: "Group values", icon: "grid", editor: "group" });
  if (k === "string") out.push({ label: "Read as a date", icon: "calendar", editor: "convert" });
  out.push({ label: "Fill empty cells", icon: "bolt", editor: "fill_null", note: c.nulls ? `${c.nulls.toLocaleString()} empty` : "none empty" });
  if (bigquery && PREDICTABLE.has(c.bq_type)) out.push({ label: "Predict empty cells", icon: "trend", editor: "predict" });
  if (k === "string" || ["RECORD", "STRUCT", "JSON"].includes(c.bq_type)) out.push({ label: k === "string" ? "Flatten JSON" : "Flatten", icon: "braces", editor: "flatten" });
  if (k === "list" || k === "string") out.push({ label: k === "list" ? "Make a row for each item" : "Split into rows", icon: "list", editor: "unnest" });
  if (bigquery && c.bq_type === "STRING") out.push({ label: "Extract from text", icon: "sparkle", editor: "extract" });
  if (c.bq_type === "STRING") out.push({ label: "Enrich text", icon: "sparkle", editor: "enrich" });
  out.push({ label: "Write a formula", icon: "code", editor: "custom" });
  return out;
}

/** The chosen column: its type and name, and the steps that suit it. A step's form opens under its name. */
export default function ColumnPanel({ column: c, total, bigquery, open, form, busy, onStep, onEditor, onClose }: {
  column: TransformColumn;
  total: number;
  bigquery: boolean;
  /** The form that is open for this column, and its contents. */
  open: string | null;
  form: ReactNode;
  busy: boolean;
  onStep: (step: TransformStep) => void;
  onEditor: (kind: EditorKind | ShapeKind) => void;
  onClose: () => void;
}) {
  const [list, setList] = useState<string | null>(null);
  const items = actions(c, bigquery);
  const placed = items.some((i) => i.editor === open);
  return (
    <aside className="panel column-panel" aria-label={`Change ${c.name}`}>
      <div className="column-panel-head">
        <Icon name={kindIcon(c.kind)} size={17} />
        <h2 title={c.name}>{c.name}</h2>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close column"><Icon name="close" size={17} /></button>
      </div>
      <div className="column-panel-bar">
        <Popover className="btn small drop" role="menu" title="Change type" label={`Type: ${typeName(c.bq_type)}`}
          button={<><span className="drop-text">{TYPES[c.bq_type] ?? KIND_LABELS[c.kind] ?? c.bq_type}</span><Icon name="chevron" size={14} /></>}>
          <div className="menu-title">Change type to</div>
          {Object.entries(TYPES).filter(([t]) => t !== c.bq_type && t !== "GEOGRAPHY").map(([t, label]) => (
            <MenuItem key={t} disabled={busy} end={t} onClick={() => onStep({ kind: "convert", attribute: c.name, params: { to: t } })}>{label}</MenuItem>
          ))}
        </Popover>
        <button type="button" className={`btn small${open === "rename" ? " on" : ""}`} onClick={() => onEditor("rename")}><Icon name="edit" size={14} />Rename</button>
        <button type="button" className="btn small icon" disabled={busy} aria-label="Delete column" title="Delete column"
          onClick={() => onStep({ kind: "delete_attribute", attribute: c.name })}><Icon name="trash" size={15} /></button>
      </div>
      <p className="muted small">
        {percent(total - c.nulls, total)} filled{c.distinct !== null ? `, ${plural(Math.min(c.distinct, Math.max(0, total - c.nulls)), "different value")}` : ""}
      </p>
      {form && !placed && <div className="column-form">{form}</div>}
      <ul className="action-list" aria-label="Steps for this column">
        {items.map((i) => {
          const on = (i.editor && i.editor === open) || list === i.label;
          return (
            <li key={i.label}>
              <button type="button" className={on ? "active" : ""} disabled={busy && !!i.step} aria-expanded={i.step ? undefined : !!on}
                onClick={() => {
                  if (i.step) onStep(i.step);
                  else if (i.choices) setList(on ? null : i.label);
                  else onEditor(i.editor!);
                }}>
                <Icon name={i.icon} size={16} /><span>{i.label}</span>
                {i.note && <span className="muted small">{i.note}</span>}
                {i.choices && <Icon name="chevron" size={14} />}
              </button>
              {i.choices && list === i.label && (
                <ul className="action-choices" aria-label={i.label}>
                  {i.choices.map((x) => (
                    <li key={x.label}><button type="button" disabled={busy} onClick={() => { setList(null); onStep(x.step); }}>{x.label}</button></li>
                  ))}
                </ul>
              )}
              {i.editor && i.editor === open && form && <div className="column-form">{form}</div>}
            </li>
          );
        })}
      </ul>
    </aside>
  );
}
