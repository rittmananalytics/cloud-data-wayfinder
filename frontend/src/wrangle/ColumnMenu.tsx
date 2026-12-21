import { useEffect, useRef, useState } from "react";
import { TransformColumn, TransformStep } from "../api";
import { ShapeKind } from "./ShapeEditor";
import { EditorKind } from "./StepEditor";

interface Props {
  column: TransformColumn;
  onQuick: (step: TransformStep) => void;
  onEditor: (kind: EditorKind | ShapeKind) => void;
  onClose: () => void;
  // AI.PREDICT needs BigQuery.
  bigquery?: boolean;
}

interface Item {
  label: string;
  run?: () => void;
  children?: Item[];
}

const TYPES = ["STRING", "INT64", "FLOAT64", "NUMERIC", "BOOL", "DATE", "DATETIME", "TIMESTAMP"];

const PREDICTABLE = new Set(["STRING", "BOOL", "BOOLEAN", "INT64", "INTEGER", "FLOAT64", "FLOAT", "NUMERIC", "BIGNUMERIC"]);

export default function ColumnMenu({ column, onQuick, onEditor, onClose, bigquery }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState<string | null>(null);
  const a = column.name;
  const k = column.kind;

  useEffect(() => {
    function away(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) onClose();
    }
    function esc(e: KeyboardEvent) {
      if (e.key === "Escape") onClose();
    }
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [onClose]);

  const q = (step: TransformStep) => () => onQuick({ attribute: a, ...step });
  const quick: Item[] = [
    {
      label: "Change type",
      children: TYPES.filter((t) => t !== column.bq_type).map((t) => ({ label: t, run: q({ kind: "convert", params: { to: t } }) })),
    },
  ];
  if (k === "string") {
    quick.push(
      { label: "Trim whitespace", run: q({ kind: "trim" }) },
      {
        label: "Upper, lower or title case",
        children: [
          { label: "UPPER CASE", run: q({ kind: "case", params: { mode: "upper" } }) },
          { label: "lower case", run: q({ kind: "case", params: { mode: "lower" } }) },
          { label: "Title Case", run: q({ kind: "case", params: { mode: "title" } }) },
        ],
      },
    );
  }
  if (k === "number") {
    quick.push({
      label: "Round",
      children: [0, 1, 2].map((d) => ({ label: `${d} decimal place${d === 1 ? "" : "s"}`, run: q({ kind: "round", params: { digits: d } }) })),
    });
  }
  if (k === "date") {
    const grains = column.bq_type === "DATE" ? ["DAY", "WEEK", "MONTH", "QUARTER", "YEAR"] : ["HOUR", "DAY", "WEEK", "MONTH", "QUARTER", "YEAR"];
    quick.push(
      { label: "Truncate", children: grains.map((g) => ({ label: `To ${g.toLowerCase()}`, run: q({ kind: "date_trunc", params: { grain: g } }) })) },
      {
        label: "Extract to new attribute",
        children: [
          ["YEAR", "year"], ["QUARTER", "quarter"], ["MONTH", "month"], ["MONTH_NAME", "month_name"],
          ["DAY_NAME", "day_name"], ["DAYOFWEEK", "day_of_week"], ...(column.bq_type === "DATE" ? [] : [["HOUR", "hour"]]),
        ].map(([part, suffix]) => ({
          label: suffix.replace(/_/g, " "),
          run: q({ kind: "date_part", params: { part }, new_attribute: `${a}_${suffix}` }),
        })),
      },
    );
  }

  const advanced: Item[] = [];
  if (k === "string" || k === "boolean" || k === "number") advanced.push({ label: "Group values…", run: () => onEditor("group") });
  if (k === "number") advanced.push({ label: "Bin numbers…", run: () => onEditor("bin") });
  if (k === "string") {
    advanced.push(
      { label: "Split…", run: () => onEditor("split") },
      { label: "Find and replace…", run: () => onEditor("replace") },
      { label: "Convert with a format…", run: () => onEditor("convert") },
    );
  }
  if (k === "date") advanced.push({ label: "Format as text…", run: () => onEditor("convert") });
  if (k === "string" || ["RECORD", "STRUCT", "JSON"].includes(column.bq_type)) {
    advanced.push({ label: k === "string" ? "Flatten JSON…" : "Flatten…", run: () => onEditor("flatten") });
  }
  if (k === "list") advanced.push({ label: "Unnest into records…", run: () => onEditor("unnest") });
  if (k === "string") advanced.push({ label: "Split into records…", run: () => onEditor("unnest") });
  if (bigquery && PREDICTABLE.has(column.bq_type)) advanced.push({ label: "Predict missing values…", run: () => onEditor("predict") });
  if (bigquery && column.bq_type === "STRING") advanced.push({ label: "Extract from text…", run: () => onEditor("extract") });
  if (column.bq_type === "STRING") advanced.push({ label: "Enrich text…", run: () => onEditor("enrich") });
  advanced.push(
    { label: "Fill missing values…", run: () => onEditor("fill_null") },
    { label: "Custom transform (SQL)…", run: () => onEditor("custom") },
  );
  const other: Item[] = [
    { label: "Rename…", run: () => onEditor("rename") },
    { label: "Delete attribute", run: q({ kind: "delete_attribute" }) },
  ];

  function render(items: Item[]) {
    return items.map((item) => (
      <li key={item.label}>
        <button
          className={`menu-item${item.children ? " parent" : ""}${open === item.label ? " open" : ""}`}
          onClick={() => {
            if (item.children) setOpen(open === item.label ? null : item.label);
            else { item.run?.(); onClose(); }
          }}
          aria-expanded={item.children ? open === item.label : undefined}
        >
          {item.label}{item.children && <span className="menu-caret">›</span>}
        </button>
        {item.children && open === item.label && <ul className="submenu">{render(item.children)}</ul>}
      </li>
    ));
  }

  return (
    <div className="column-menu" ref={ref} role="menu">
      <div className="menu-heading">Quick transforms</div>
      <ul>{render(quick)}</ul>
      <div className="menu-heading">Advanced</div>
      <ul>{render(advanced)}</ul>
      <div className="menu-heading">Other</div>
      <ul>{render(other)}</ul>
    </div>
  );
}
