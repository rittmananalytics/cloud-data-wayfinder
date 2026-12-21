import { useState } from "react";
import { plural, TransformColumn, TransformStep } from "../api";
import { KIND_LABELS, percent } from "../analyze/format";
import Icon from "../components/Icon";
import { MenuItem } from "../components/ui";
import { ShapeKind } from "./ShapeEditor";
import { EditorKind, TYPES } from "./StepEditor";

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

/** The menu under a column's heading: its type, and the steps that suit it. */
export default function ColumnMenu({ column: c, total, bigquery, busy, onStep, onEditor }: {
  column: TransformColumn;
  total: number;
  bigquery: boolean;
  busy: boolean;
  onStep: (step: TransformStep) => void;
  onEditor: (kind: EditorKind | ShapeKind) => void;
}) {
  const [list, setList] = useState<string | null>(null);
  const types: Item = {
    label: "Change type", icon: "swap", note: TYPES[c.bq_type] ?? KIND_LABELS[c.kind] ?? c.bq_type,
    choices: Object.entries(TYPES).filter(([t]) => t !== c.bq_type && t !== "GEOGRAPHY").map(([t, label]) => ({
      label, step: { kind: "convert", attribute: c.name, params: { to: t } } })),
  };
  const line = (i: Item) => {
    if (i.step) return <MenuItem key={i.label} icon={i.icon} disabled={busy} end={i.note} onClick={() => onStep(i.step!)}>{i.label}</MenuItem>;
    if (i.editor) return <MenuItem key={i.label} icon={i.icon} end={i.note} onClick={() => onEditor(i.editor!)}>{i.label}…</MenuItem>;
    const on = list === i.label;
    return (
      <div key={i.label} role="none">
        <button type="button" role="menuitem" className={`menu-item${on ? " chosen" : ""}`} aria-expanded={on} onClick={() => setList(on ? null : i.label)}>
          <Icon name={i.icon} size={16} /><span>{i.label}</span>
          <span className="end menu-more">{i.note}<Icon name={on ? "chevron" : "chevron-right"} size={14} /></span>
        </button>
        {on && (
          <div role="group" aria-label={i.label} className="menu-choices">
            {i.choices!.map((x) => <MenuItem key={x.label} disabled={busy} onClick={() => onStep(x.step)}>{x.label}</MenuItem>)}
          </div>
        )}
      </div>
    );
  };
  return (
    <div className="column-menu" role="none">
      <p className="menu-title">
        {percent(total - c.nulls, total)} filled{c.distinct !== null ? `, ${plural(Math.min(c.distinct, Math.max(0, total - c.nulls)), "different value")}` : ""}
      </p>
      {line(types)}
      {line({ label: "Rename", icon: "edit", editor: "rename" })}
      <hr className="menu-sep" />
      {actions(c, bigquery).map(line)}
      <hr className="menu-sep" />
      <MenuItem icon="trash" danger disabled={busy} onClick={() => onStep({ kind: "delete_attribute", attribute: c.name })}>Delete column</MenuItem>
    </div>
  );
}
