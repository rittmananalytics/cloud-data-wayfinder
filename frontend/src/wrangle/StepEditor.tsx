import { ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { api, Refinement, TransformColumn, TransformStep } from "../api";
import Icon from "../components/Icon";
import { Seg } from "../components/ui";
import { FUNCTIONS } from "./functions";

export type EditorKind = "custom" | "group" | "bin" | "split" | "replace" | "rename" | "fill_null" | "convert";

/** BigQuery types that a column can be given, in words. */
export const TYPES: Record<string, string> = {
  STRING: "Text", INT64: "Whole number", FLOAT64: "Number", NUMERIC: "Exact decimal", BOOL: "Yes or no",
  DATE: "Date", DATETIME: "Date and time", TIMESTAMP: "Time in UTC", GEOGRAPHY: "Place",
};
export const typeName = (t: string) => (TYPES[t] ? `${TYPES[t]} (${t})` : t);

export const EDITOR_TITLES: Record<EditorKind, string> = {
  custom: "Formula", group: "Group values", bin: "Group into bands", split: "Split and keep a part", replace: "Find and replace",
  rename: "Rename", fill_null: "Fill empty cells", convert: "Change with a format",
};

interface Props {
  datasetId: string;
  kind: EditorKind;
  attribute: string;
  columns: TransformColumn[];
  steps: TransformStep[];
  refinements: Refinement[];
  // The step being edited, when changing an existing step.
  initial?: TransformStep;
  busy: boolean;
  error: string;
  effect: string;
  onPreview: (step: TransformStep) => void;
  onAdd: (step: TransformStep) => void;
  onCancel: () => void;
}

interface Group {
  name: string;
  values: string[];
}

/** Messages and buttons at the foot of every step form. */
export function FormFoot({ step, canRun, busy, editing, error, effect, onPreview, onAdd, onCancel }: {
  step: TransformStep | null; canRun: boolean; busy: boolean; editing: boolean; error: string; effect: string;
  onPreview: (step: TransformStep) => void; onAdd: (step: TransformStep) => void; onCancel: () => void;
}) {
  return (
    <div className="editor-foot">
      {(error || effect) && <p className={`editor-status${error ? " error" : ""}`} role="status">{error || effect}</p>}
      <div className="row-actions">
        <button type="button" className="btn small primary" disabled={!canRun || busy} onClick={() => step && onAdd(step)}>{editing ? "Update step" : "Add step"}</button>
        <button type="button" className="btn small" disabled={!canRun || busy} onClick={() => step && onPreview(step)}>Preview</button>
        <button type="button" className="btn small ghost" onClick={onCancel}>Cancel</button>
      </div>
    </div>
  );
}

export default function StepEditor(props: Props) {
  const { kind, attribute, columns, initial } = props;
  const col = columns.find((c) => c.name === attribute);
  const p = (initial?.params ?? {}) as Record<string, unknown>;

  // Target: change the column or write a new one.
  const [asNew, setAsNew] = useState(kind === "custom" ? true : !!initial?.new_attribute);
  const [newName, setNewName] = useState(initial?.new_attribute ?? (kind === "custom" ? "" : `${attribute}_${kind === "group" ? "group" : kind === "bin" ? "band" : "new"}`));

  // Custom
  const [expression, setExpression] = useState(String(p.expression ?? ""));
  const [outType, setOutType] = useState(String(p.type ?? "STRING"));
  const [useFilters, setUseFilters] = useState(!!initial?.condition?.length);
  const [picker, setPicker] = useState<"functions" | "columns">("functions");
  const [pickerFilter, setPickerFilter] = useState("");
  const textRef = useRef<HTMLTextAreaElement>(null);

  // Group
  const [values, setValues] = useState<{ value: string | null; count: number }[] | null>(null);
  const [valueFilter, setValueFilter] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [groups, setGroups] = useState<Group[]>((p.groups as Group[]) ?? []);
  const [groupName, setGroupName] = useState("");
  const [other, setOther] = useState(String(p.other ?? "pass"));
  const [otherLabel, setOtherLabel] = useState(String(p.other_label ?? "Other"));

  // Bin
  const [binMethod, setBinMethod] = useState(String(p.method ?? "width"));
  const [width, setWidth] = useState(String(p.width ?? ""));
  const [start, setStart] = useState(String(p.start ?? "0"));
  const [edges, setEdges] = useState(((p.edges as number[]) ?? []).join(", "));
  const [labels, setLabels] = useState(((p.labels as string[]) ?? []).join(", "));

  // Split, replace, fill, convert
  const [delimiter, setDelimiter] = useState(String(p.delimiter ?? ","));
  const [part, setPart] = useState(String(p.part ?? "1"));
  const [find, setFind] = useState(String(p.find ?? ""));
  const [replacement, setReplacement] = useState(String(p.replace ?? ""));
  const [regex, setRegex] = useState(!!p.regex);
  const [fill, setFill] = useState(String(p.value ?? ""));
  const [convertTo, setConvertTo] = useState(String(p.to ?? (columns.find((c) => c.name === attribute)?.kind === "date" ? "STRING" : "DATE")));
  const [format, setFormat] = useState(String(p.format ?? "%d/%m/%Y"));
  const [renameTo, setRenameTo] = useState(initial?.new_attribute ?? "");

  const stepsKey = JSON.stringify(props.steps);
  useEffect(() => {
    if (kind !== "group") return;
    let live = true;
    api.scriptValues(props.datasetId, props.steps, attribute)
      .then((v) => live && setValues(v))
      .catch(() => live && setValues([]));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, attribute, props.datasetId, stepsKey]);

  const grouped = useMemo(() => new Set(groups.flatMap((g) => g.values)), [groups]);

  function build(): TransformStep | null {
    const target = asNew ? newName.trim() : "";
    switch (kind) {
      case "custom": {
        const name = newName.trim();
        const existing = columns.some((c) => c.name === name);
        return {
          kind: "custom",
          attribute: existing ? name : "",
          new_attribute: existing ? "" : name,
          params: { expression, type: outType },
          condition: useFilters ? props.refinements : [],
        };
      }
      case "group":
        return { kind, attribute, new_attribute: target, params: { groups, other, other_label: otherLabel } };
      case "bin": {
        const params: Record<string, unknown> = binMethod === "width"
          ? { method: "width", width: Number(width), start: Number(start || 0) }
          : {
              method: "edges",
              edges: edges.split(",").map((x) => x.trim()).filter(Boolean).map(Number),
              labels: labels.split(",").map((x) => x.trim()).filter(Boolean),
            };
        return { kind, attribute, new_attribute: target, params };
      }
      case "split":
        return { kind, attribute, new_attribute: target, params: { delimiter, part: Number(part) } };
      case "replace":
        return { kind, attribute, new_attribute: target, params: { find, replace: replacement, regex } };
      case "fill_null":
        return { kind, attribute, new_attribute: target, params: { value: fill } };
      case "convert":
        return { kind, attribute, new_attribute: target, params: { to: convertTo, format } };
      case "rename":
        return { kind, attribute, new_attribute: renameTo.trim() };
    }
    return null;
  }

  function insert(text: string) {
    const el = textRef.current;
    if (!el) { setExpression(expression + text); return; }
    const s = el.selectionStart ?? expression.length;
    const e = el.selectionEnd ?? expression.length;
    const next = expression.slice(0, s) + text + expression.slice(e);
    setExpression(next);
    requestAnimationFrame(() => {
      el.focus();
      const pos = s + (text.includes("(") ? text.indexOf("(") + 1 : text.length);
      el.setSelectionRange(pos, pos);
    });
  }

  function addGroup() {
    const name = groupName.trim();
    if (!name || !selected.size) return;
    setGroups([...groups.filter((g) => g.name !== name), {
      name,
      values: [...(groups.find((g) => g.name === name)?.values ?? []), ...selected],
    }]);
    setSelected(new Set());
    setGroupName("");
  }

  const step = build();
  const canRun = !!step && (kind !== "custom" || (!!expression.trim() && !!newName.trim()))
    && (kind !== "group" || groups.length > 0) && (kind !== "rename" || !!renameTo.trim())
    && (!asNew || kind === "custom" || kind === "rename" || !!newName.trim());
  const foot = (
    <FormFoot step={step} canRun={canRun} busy={props.busy} editing={!!initial} error={props.error} effect={props.effect}
      onPreview={props.onPreview} onAdd={props.onAdd} onCancel={props.onCancel} />
  );

  if (kind === "custom") {
    const t = pickerFilter.trim().toLowerCase();
    const functions = FUNCTIONS.filter((fn) => !t || `${fn.template} ${fn.help} ${fn.family}`.toLowerCase().includes(t));
    const families = [...new Set(functions.map((fn) => fn.family))];
    const lines = Math.max(5, expression.split("\n").length);
    return (
      <section className="step-editor formula" aria-label="Formula">
        <div className="editor-head"><h2>{initial ? "Change the formula" : attribute ? `Write a formula for ${attribute}` : "Add a column"}</h2>
          <button type="button" className="icon-btn" onClick={props.onCancel} aria-label="Close"><Icon name="close" size={17} /></button></div>
        <div className="formula-split">
          <div className="formula-main">
            <div className="field-pair">
              <label className="field">Column name
                <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="trip_length" list="column-names" />
                <datalist id="column-names">{columns.map((c) => <option key={c.name} value={c.name} />)}</datalist>
              </label>
              <label className="field">Type
                <select value={outType} onChange={(e) => setOutType(e.target.value)}>
                  {Object.keys(TYPES).map((x) => <option key={x} value={x}>{typeName(x)}</option>)}
                </select>
              </label>
            </div>
            <div className="field"><span>Formula, in BigQuery SQL</span>
              <div className="code-box">
                <div className="code-lines" aria-hidden="true">{Array.from({ length: lines }, (_, i) => <span key={i}>{i + 1}</span>)}</div>
                <textarea ref={textRef} value={expression} onChange={(e) => setExpression(e.target.value)} rows={lines} spellCheck={false} autoFocus
                  aria-label="Formula" placeholder="CASE WHEN price > 20 THEN 'High' ELSE 'Normal' END" />
              </div>
            </div>
            <p className="muted small">Use the name of a column that exists to change that column.</p>
            {props.refinements.length > 0 && (
              <label className="check small"><input type="checkbox" checked={useFilters} onChange={(e) => setUseFilters(e.target.checked)} />
                Only for the filtered rows. Other rows keep their value.</label>
            )}
            {foot}
          </div>
          <div className="formula-help">
            <Seg label="Insert" value={picker} onChange={setPicker} items={[{ id: "functions", label: "Functions" }, { id: "columns", label: "Columns" }]} />
            <label className="field-box"><Icon name="search" size={15} />
              <input value={pickerFilter} onChange={(e) => setPickerFilter(e.target.value)} placeholder="Find" aria-label={`Find ${picker}`} /></label>
            <div className="formula-list">
              {picker === "functions" ? families.map((f) => (
                <div key={f}><div className="menu-title">{f}</div>
                  <ul>{functions.filter((fn) => fn.family === f).map((fn) => (
                    <li key={fn.template}><button type="button" onClick={() => insert(fn.template)} title={fn.help}><code>{fn.template}</code></button></li>
                  ))}</ul></div>
              )) : (
                <ul>{columns.filter((c) => !t || c.name.toLowerCase().includes(t)).map((c) => (
                  <li key={c.name}><button type="button" onClick={() => insert(/^[A-Za-z_]\w*$/.test(c.name) ? c.name : `\`${c.name}\``)}><code>{c.name}</code><span className="muted small">{TYPES[c.bq_type] ?? c.bq_type}</span></button></li>
                ))}</ul>
              )}
            </div>
          </div>
        </div>
      </section>
    );
  }

  const shown = (values ?? []).filter((v) => v.value !== null && !grouped.has(String(v.value)) &&
    (!valueFilter || String(v.value).toLowerCase().includes(valueFilter.toLowerCase())));
  let fields: ReactNode = null;
  if (kind === "group") {
    fields = (
      <>
        <div className="group-values">
          <input value={valueFilter} onChange={(e) => setValueFilter(e.target.value)} placeholder="Find a value" aria-label="Find a value" />
          <ul>
            {values === null && <li className="muted small">Loading values…</li>}
            {values !== null && !shown.length && <li className="muted small">{values.length ? "No other values" : "No values"}</li>}
            {shown.map((v) => {
              const key = String(v.value);
              return (
                <li key={key}><label className="value-row">
                  <input type="checkbox" checked={selected.has(key)} onChange={() => {
                    const next = new Set(selected);
                    if (next.has(key)) next.delete(key); else next.add(key);
                    setSelected(next);
                  }} />
                  <span className="value-text">{key}</span><span className="muted small">{v.count.toLocaleString()}</span>
                </label></li>
              );
            })}
          </ul>
          <div className="group-add">
            <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" aria-label="Group name"
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addGroup(); } }} />
            <button type="button" className="btn small" onClick={addGroup} disabled={!groupName.trim() || !selected.size}>Group{selected.size ? ` ${selected.size}` : ""}</button>
          </div>
        </div>
        <div className="group-made">
        {!groups.length && <p className="muted small">Tick values, name the group, then choose Group.</p>}
        {groups.map((g) => (
          <div key={g.name} className="group-item">
            <span><strong>{g.name}</strong><span className="muted small" title={g.values.join(", ")}>{g.values.join(", ")}</span></span>
            <button type="button" className="icon-btn" onClick={() => setGroups(groups.filter((x) => x !== g))} aria-label={`Remove group ${g.name}`}><Icon name="close" size={14} /></button>
          </div>
        ))}
        <fieldset className="radios"><legend>Other values</legend>
          <label className="check"><input type="radio" checked={other === "pass"} onChange={() => setOther("pass")} />Stay as they are</label>
          <label className="check"><input type="radio" checked={other === "other"} onChange={() => setOther("other")} />Go in a group called
            <input value={otherLabel} onChange={(e) => setOtherLabel(e.target.value)} disabled={other !== "other"} aria-label="Name for other values" /></label>
          <label className="check"><input type="radio" checked={other === "null"} onChange={() => setOther("null")} />Become empty</label>
        </fieldset>
        </div>
      </>
    );
  } else if (kind === "bin") {
    fields = (
      <>
        <Seg label="Bands" value={binMethod} onChange={setBinMethod} items={[{ id: "width", label: "Equal" }, { id: "edges", label: "Set your own" }]} />
        {binMethod === "width" ? (
          <>
            <div className="field-pair">
              <label className="field">Every<input value={width} onChange={(e) => setWidth(e.target.value)} inputMode="decimal" placeholder="10" /></label>
              <label className="field">From<input value={start} onChange={(e) => setStart(e.target.value)} inputMode="decimal" /></label>
            </div>
            <p className="muted small">Each value becomes the low end of its band.</p>
          </>
        ) : (
          <>
            <label className="field">Edges<input value={edges} onChange={(e) => setEdges(e.target.value)} placeholder="10, 20, 50" /></label>
            <label className="field">Names<input value={labels} onChange={(e) => setLabels(e.target.value)} placeholder="Short, Medium, Long, Very long" /></label>
            <p className="muted small">Names are optional. There is one more name than edges.</p>
          </>
        )}
      </>
    );
  } else if (kind === "split") {
    fields = (
      <>
        <div className="field-pair">
          <label className="field">Split at<input value={delimiter} onChange={(e) => setDelimiter(e.target.value)} /></label>
          <label className="field">Keep part<input value={part} onChange={(e) => setPart(e.target.value)} inputMode="numeric" /></label>
        </div>
        <p className="muted small">The first part is 1. Use -1 for the last part.</p>
      </>
    );
  } else if (kind === "replace") {
    fields = (
      <>
        <label className="field">Find<input value={find} onChange={(e) => setFind(e.target.value)} autoFocus /></label>
        <label className="field">Replace with<input value={replacement} onChange={(e) => setReplacement(e.target.value)} /></label>
        <label className="check small"><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} />Regular expression</label>
      </>
    );
  } else if (kind === "fill_null") {
    fields = <label className="field">Fill with<input value={fill} onChange={(e) => setFill(e.target.value)} autoFocus /></label>;
  } else if (kind === "convert") {
    fields = (
      <>
        <label className="field">Convert to
          <select value={convertTo} onChange={(e) => setConvertTo(e.target.value)}>
            {["DATE", "DATETIME", "TIMESTAMP", "TIME", "STRING"].map((x) => <option key={x} value={x}>{typeName(x)}</option>)}
          </select>
        </label>
        <label className="field">Format<input value={format} onChange={(e) => setFormat(e.target.value)} /></label>
        <p className="muted small">BigQuery format codes, such as %d/%m/%Y or %Y-%m-%d %H:%M.</p>
      </>
    );
  } else if (kind === "rename") {
    fields = <label className="field">New name<input value={renameTo} onChange={(e) => setRenameTo(e.target.value)} placeholder={attribute} autoFocus /></label>;
  }

  return (
    <section className="step-editor column-step" aria-label={`${EDITOR_TITLES[kind]}: ${attribute}`}>
      <div className="editor-head"><h2>{EDITOR_TITLES[kind]}: {attribute}</h2>
        <button type="button" className="icon-btn" onClick={props.onCancel} aria-label="Close"><Icon name="close" size={17} /></button></div>
      <div className="column-step-body">
      {fields}
      {kind !== "rename" && (
        <>
          <label className="check small"><input type="checkbox" checked={asNew} onChange={(e) => setAsNew(e.target.checked)} />Keep {attribute} and add a column</label>
          {asNew && <input value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New column name" />}
        </>
      )}
      </div>
      {foot}
    </section>
  );
}
