import { useEffect, useMemo, useRef, useState } from "react";
import { api, Refinement, TransformColumn, TransformStep } from "../api";
import Icon from "../components/Icon";
import { FUNCTIONS } from "./functions";

export type EditorKind = "custom" | "group" | "bin" | "split" | "replace" | "rename" | "fill_null" | "convert";

export const EDITOR_TITLES: Record<EditorKind, string> = {
  custom: "Transformation editor",
  group: "Group values",
  bin: "Bin numbers",
  split: "Split",
  replace: "Find and replace",
  rename: "Rename attribute",
  fill_null: "Fill missing values",
  convert: "Convert with a format",
};

export const OUTPUT_TYPES = ["STRING", "INT64", "FLOAT64", "NUMERIC", "BOOL", "DATE", "DATETIME", "TIMESTAMP", "GEOGRAPHY"];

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

export default function StepEditor(props: Props) {
  const { kind, attribute, columns, initial } = props;
  const col = columns.find((c) => c.name === attribute);
  const p = (initial?.params ?? {}) as Record<string, unknown>;

  // Target: change in place or write a new attribute.
  const [asNew, setAsNew] = useState(kind === "custom" ? true : !!initial?.new_attribute);
  const [newName, setNewName] = useState(initial?.new_attribute ?? (kind === "custom" ? "" : `${attribute}_${kind === "group" ? "group" : kind === "bin" ? "band" : "new"}`));

  // Custom
  const [expression, setExpression] = useState(String(p.expression ?? ""));
  const [outType, setOutType] = useState(String(p.type ?? "STRING"));
  const [useRefinements, setUseRefinements] = useState(!!initial?.condition?.length);
  const [picker, setPicker] = useState<"functions" | "attributes" | null>(null);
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
  const [convertTo, setConvertTo] = useState(String(p.to ?? "DATE"));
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
          condition: useRefinements ? props.refinements : [],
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

  const lines = Math.max(6, expression.split("\n").length);
  const filteredFns = FUNCTIONS.filter((fn) => fn.template.toLowerCase().includes(pickerFilter.toLowerCase()) || fn.family.toLowerCase().includes(pickerFilter.toLowerCase()));
  const filteredCols = columns.filter((c) => c.name.toLowerCase().includes(pickerFilter.toLowerCase()));
  const shownValues = (values ?? []).filter((v) => !grouped.has(String(v.value)) && (!valueFilter || String(v.value).toLowerCase().includes(valueFilter.toLowerCase())));

  const step = build();
  const canRun = !!step && (kind !== "custom" || (!!expression.trim() && !!newName.trim()))
    && (kind !== "group" || groups.length > 0) && (kind !== "rename" || !!renameTo.trim())
    && (!asNew || kind === "custom" || kind === "rename" || !!newName.trim());

  return (
    <div className="step-editor">
      <div className="step-editor-main">
        <div className="step-editor-head">
          <h2>{EDITOR_TITLES[kind]}</h2>
          {kind === "custom" ? (
            <>
              <span className="muted small">BigQuery SQL expression</span>
              <div className="spacer" />
              <button className={`btn small${picker === "functions" ? " on" : ""}`} onClick={() => setPicker(picker === "functions" ? null : "functions")}>Functions</button>
              <button className={`btn small${picker === "attributes" ? " on" : ""}`} onClick={() => setPicker(picker === "attributes" ? null : "attributes")}>Attributes</button>
            </>
          ) : (
            <span className="muted small">{attribute} · {col?.bq_type ?? ""}</span>
          )}
        </div>

        {kind === "custom" && (
          <div className="expr-wrap">
            {props.refinements.length > 0 && (
              <label className="check small">
                <input type="checkbox" checked={useRefinements} onChange={(e) => setUseRefinements(e.target.checked)} />
                Use the current refinements as a condition (other records keep their value)
              </label>
            )}
            <div className="expr-editor">
              <div className="expr-lines" aria-hidden="true">
                {Array.from({ length: lines }, (_, i) => <span key={i}>{i + 1}</span>)}
              </div>
              <textarea
                ref={textRef}
                value={expression}
                onChange={(e) => setExpression(e.target.value)}
                rows={lines}
                spellCheck={false}
                aria-label="Expression"
                placeholder="For example: CASE WHEN price > 20 THEN 'High' ELSE 'Normal' END"
              />
              {picker && (
                <div className="expr-picker">
                  <div className="expr-picker-head">
                    <span>Double-click to insert {picker === "functions" ? "a function" : "an attribute"}</span>
                    <button className="icon-btn" onClick={() => setPicker(null)} aria-label="Close"><Icon name="close" size={14} /></button>
                  </div>
                  <input value={pickerFilter} onChange={(e) => setPickerFilter(e.target.value)} placeholder="Filter" aria-label="Filter" autoFocus />
                  <ul>
                    {picker === "functions"
                      ? filteredFns.map((fn) => (
                          <li key={fn.template} onDoubleClick={() => insert(fn.template)} title={fn.help}>
                            <code>{fn.template}</code><span className="muted small">{fn.help}</span>
                          </li>
                        ))
                      : filteredCols.map((c) => (
                          <li key={c.name} onDoubleClick={() => insert(c.name)}>
                            <code>{c.name}</code><span className="muted small">{c.bq_type}</span>
                          </li>
                        ))}
                  </ul>
                </div>
              )}
            </div>
          </div>
        )}

        {kind === "group" && (
          <div className="group-editor">
            <div className="group-values">
              <input value={valueFilter} onChange={(e) => setValueFilter(e.target.value)} placeholder="Search values" aria-label="Search values" />
              <ul>
                {values === null && <li className="muted">Loading values…</li>}
                {values !== null && !shownValues.length && <li className="muted small empty-values">{values.length ? "No other values" : "No values"}</li>}
                {shownValues.map((v) => {
                  const key = String(v.value);
                  if (v.value === null) return null;
                  return (
                    <li key={key}>
                      <label>
                        <input type="checkbox" checked={selected.has(key)} onChange={() => {
                          const next = new Set(selected);
                          if (next.has(key)) next.delete(key); else next.add(key);
                          setSelected(next);
                        }} />
                        <span className="value-text">{key}</span>
                        <span className="muted small">{v.count.toLocaleString()}</span>
                      </label>
                    </li>
                  );
                })}
              </ul>
              <div className="group-add">
                <input value={groupName} onChange={(e) => setGroupName(e.target.value)} placeholder="Group name" aria-label="Group name"
                  onKeyDown={(e) => e.key === "Enter" && addGroup()} />
                <button className="btn small" onClick={addGroup} disabled={!groupName.trim() || !selected.size}>
                  <Icon name="plus" size={13} /> Group {selected.size ? `${selected.size} value${selected.size > 1 ? "s" : ""}` : ""}
                </button>
              </div>
            </div>
            <div className="group-list">
              {groups.length === 0 && <p className="muted small">Tick values on the left, name the group, then add it.</p>}
              {groups.map((g) => (
                <div key={g.name} className="group-item">
                  <div><strong>{g.name}</strong> <span className="muted small">{g.values.length} value{g.values.length > 1 ? "s" : ""}</span>
                    <button className="icon-btn" onClick={() => setGroups(groups.filter((x) => x !== g))} aria-label={`Remove group ${g.name}`}><Icon name="close" size={13} /></button>
                  </div>
                  <div className="muted small group-members">{g.values.join(", ")}</div>
                </div>
              ))}
              <div className="radio-row small">
                <label><input type="radio" checked={other === "pass"} onChange={() => setOther("pass")} /> Keep other values as they are</label>
                <label><input type="radio" checked={other === "other"} onChange={() => setOther("other")} /> Put other values in
                  <input className="inline" value={otherLabel} onChange={(e) => setOtherLabel(e.target.value)} disabled={other !== "other"} aria-label="Label for other values" />
                </label>
                <label><input type="radio" checked={other === "null"} onChange={() => setOther("null")} /> Make other values missing</label>
              </div>
            </div>
          </div>
        )}

        {kind === "bin" && (
          <div className="form-rows">
            <div className="radio-row">
              <label><input type="radio" checked={binMethod === "width"} onChange={() => setBinMethod("width")} /> Equal width</label>
              <label><input type="radio" checked={binMethod === "edges"} onChange={() => setBinMethod("edges")} /> Set edges and labels</label>
            </div>
            {binMethod === "width" ? (
              <div className="field-row">
                <label>Width <input value={width} onChange={(e) => setWidth(e.target.value)} inputMode="decimal" placeholder="10" /></label>
                <label>Start at <input value={start} onChange={(e) => setStart(e.target.value)} inputMode="decimal" /></label>
                <span className="muted small">Each value becomes the low end of its bin.</span>
              </div>
            ) : (
              <div className="field-row">
                <label>Edges <input value={edges} onChange={(e) => setEdges(e.target.value)} placeholder="10, 20, 50" /></label>
                <label className="grow">Labels (optional, one more than edges) <input value={labels} onChange={(e) => setLabels(e.target.value)} placeholder="Short, Medium, Long, Very long" /></label>
              </div>
            )}
          </div>
        )}

        {kind === "split" && (
          <div className="field-row">
            <label>Delimiter <input value={delimiter} onChange={(e) => setDelimiter(e.target.value)} /></label>
            <label>Part <input value={part} onChange={(e) => setPart(e.target.value)} inputMode="numeric" /></label>
            <span className="muted small">Parts count from 1. Use -1 for the last part.</span>
          </div>
        )}

        {kind === "replace" && (
          <div className="field-row">
            <label>Find <input value={find} onChange={(e) => setFind(e.target.value)} /></label>
            <label>Replace with <input value={replacement} onChange={(e) => setReplacement(e.target.value)} /></label>
            <label className="check"><input type="checkbox" checked={regex} onChange={(e) => setRegex(e.target.checked)} /> Regular expression</label>
          </div>
        )}

        {kind === "fill_null" && (
          <div className="field-row">
            <label>Fill missing values with <input value={fill} onChange={(e) => setFill(e.target.value)} /></label>
          </div>
        )}

        {kind === "convert" && (
          <div className="field-row">
            <label>Convert to
              <select value={convertTo} onChange={(e) => setConvertTo(e.target.value)}>
                {["DATE", "DATETIME", "TIMESTAMP", "TIME", "STRING"].map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
            <label>Format <input value={format} onChange={(e) => setFormat(e.target.value)} /></label>
            <span className="muted small">BigQuery format elements, for example %d/%m/%Y or %Y-%m-%d %H:%M</span>
          </div>
        )}

        {kind === "rename" && (
          <div className="field-row">
            <label>New name <input value={renameTo} onChange={(e) => setRenameTo(e.target.value)} autoFocus /></label>
          </div>
        )}

        {(props.error || props.effect) && (
          <div className={`editor-status${props.error ? " error" : ""}`}>{props.error || props.effect}</div>
        )}
      </div>

      <div className="step-editor-side">
        {kind === "custom" ? (
          <>
            <label>New attribute name
              <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="weather" list="attr-names" />
              <datalist id="attr-names">{columns.map((c) => <option key={c.name} value={c.name} />)}</datalist>
            </label>
            <span className="muted small">Use an existing name to change that attribute.</span>
            <label>Data type
              <select value={outType} onChange={(e) => setOutType(e.target.value)}>
                {OUTPUT_TYPES.map((t) => <option key={t}>{t}</option>)}
              </select>
            </label>
          </>
        ) : kind !== "rename" ? (
          <div className="radio-row">
            <label><input type="radio" checked={!asNew} onChange={() => setAsNew(false)} /> Apply to {attribute}</label>
            <label><input type="radio" checked={asNew} onChange={() => setAsNew(true)} /> Create a new attribute</label>
            {asNew && <input value={newName} onChange={(e) => setNewName(e.target.value)} aria-label="New attribute name" />}
          </div>
        ) : null}
        <div className="spacer" />
        <div className="editor-buttons">
          <button className="btn" onClick={props.onCancel}>Cancel</button>
          <button className="btn" disabled={!canRun || props.busy} onClick={() => step && props.onPreview(step)}>Preview</button>
          <button className="btn primary" disabled={!canRun || props.busy} onClick={() => step && props.onAdd(step)}>
            {initial ? "Update step" : "Add to script"}
          </button>
        </div>
      </div>
    </div>
  );
}
