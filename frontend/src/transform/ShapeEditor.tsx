import { useEffect, useMemo, useState } from "react";
import { api, Attribute, Dataset, Refinement, TransformColumn, TransformField, TransformStep } from "../api";

/** Editors for steps that change the shape of the data, not one value. */
export type ShapeKind = "flatten" | "unnest" | "dedupe" | "aggregate" | "validate" | "predict" | "extract" | "join" | "enrich";

export const SHAPE_TITLES: Record<ShapeKind, string> = {
  flatten: "Flatten",
  unnest: "Unnest into records",
  dedupe: "Remove duplicates",
  aggregate: "Aggregate",
  validate: "Validation rule",
  predict: "Predict attribute",
  extract: "Extract from text",
  join: "Join data sets",
  enrich: "Enrich text",
};

export const SHAPE_KINDS: ShapeKind[] = ["flatten", "unnest", "dedupe", "aggregate", "validate", "predict", "extract", "join", "enrich"];
const MAX_JOIN_KEYS = 4;
interface JoinKey { left: string; right: string }

type EnrichMethod = "keywords" | "language" | "sentiment" | "places";
const ENRICH_METHODS: { value: EnrichMethod; label: string; detail: string; model: boolean }[] = [
  { value: "keywords", label: "Key terms", detail: "The words that best describe each text, scored with TF-IDF across all records. Plain SQL, no model.", model: false },
  { value: "language", label: "Language", detail: "The language each text is written in, such as English or French.", model: true },
  { value: "sentiment", label: "Sentiment", detail: "Positive, negative, neutral or mixed, with a score from -1 to 1.", model: true },
  { value: "places", label: "Places", detail: "The main place each text names, its country and a map location.", model: true },
];

/** The attributes an Enrich step adds. Matches enrich_outputs in the backend. */
export function enrichOutputs(method: string, name: string): string[] {
  if (method === "keywords") return [`${name}_key_terms`];
  if (method === "language") return [`${name}_language`];
  if (method === "sentiment") return [`${name}_sentiment`, `${name}_sentiment_score`];
  return [`${name}_place`, `${name}_country`, `${name}_location`];
}

const JSON_TYPES = ["STRING", "INT64", "FLOAT64", "NUMERIC", "BOOL", "DATE", "DATETIME", "TIMESTAMP"];
const MEASURES: [string, string][] = [
  ["count", "Count"], ["count_distinct", "Count distinct"], ["sum", "Sum"], ["avg", "Average"], ["min", "Minimum"], ["max", "Maximum"],
];
const ORDERABLE = new Set(["number", "date", "string", "boolean"]);
const PREDICTABLE = new Set(["STRING", "BOOL", "BOOLEAN", "INT64", "INTEGER", "FLOAT64", "FLOAT", "NUMERIC", "BIGNUMERIC"]);
const MAX_FEATURES = 50;

interface Measure {
  fn: string;
  attribute: string;
  name: string;
}

interface FieldChoice extends TransformField {
  on: boolean;
}

interface Props {
  datasetId: string;
  kind: ShapeKind;
  attribute: string;
  columns: TransformColumn[];
  steps: TransformStep[];
  refinements: Refinement[];
  initial?: TransformStep;
  busy: boolean;
  error: string;
  effect: string;
  onPreview: (step: TransformStep) => void;
  onAdd: (step: TransformStep) => void;
  onCancel: () => void;
  bigquery?: boolean;
}

function measureName(m: Measure): string {
  if (m.fn === "count" && !m.attribute) return "records";
  return `${m.fn === "count_distinct" ? "distinct" : m.fn}_${m.attribute || "records"}`;
}

export default function ShapeEditor(props: Props) {
  const { kind, attribute, columns, initial } = props;
  const p = (initial?.params ?? {}) as Record<string, unknown>;
  const col = columns.find((c) => c.name === attribute);
  const isList = col?.bq_type.endsWith("[]") ?? false;

  // Flatten
  const [fields, setFields] = useState<FieldChoice[] | null>(null);
  const [fieldError, setFieldError] = useState("");
  const [keep, setKeep] = useState(!!p.keep);

  // Unnest
  const [delimiter, setDelimiter] = useState(String(p.delimiter ?? ","));
  const [position, setPosition] = useState(!!p.position);

  // Remove duplicates
  const [keys, setKeys] = useState<Set<string>>(new Set((p.keys as string[]) ?? []));
  const [keepRecord, setKeepRecord] = useState(String(p.keep ?? "any"));
  const [orderBy, setOrderBy] = useState(String(p.order_by ?? ""));

  // Aggregate
  const [groupBy, setGroupBy] = useState<Set<string>>(new Set((p.group_by as string[]) ?? []));
  const [measures, setMeasures] = useState<Measure[]>((p.measures as Measure[]) ?? [{ fn: "count", attribute: "", name: "records" }]);

  // Validation rule
  const [rule, setRule] = useState(String(p.rule ?? ""));
  const [expression, setExpression] = useState(String(p.expression ?? ""));
  const [useRefinements, setUseRefinements] = useState(!!initial?.condition?.length);

  // Predict
  const predictable = columns.filter((c) => PREDICTABLE.has(c.bq_type));
  const [label, setLabel] = useState(String(p.label ?? attribute ?? ""));
  const [features, setFeatures] = useState<Set<string>>(new Set((p.features as string[]) ?? []));
  const [fill, setFill] = useState(p.mode === "fill" || !initial);
  const [target, setTarget] = useState(initial?.new_attribute ?? "");

  // Extract from text
  const texts = columns.filter((c) => c.bq_type === "STRING");
  const [source, setSource] = useState(String(p.source ?? (col?.bq_type === "STRING" ? attribute : "")));
  const [what, setWhat] = useState(String(p.what ?? ""));
  const [fillTarget, setFillTarget] = useState(String(p.target ?? ""));

  // Enrich
  const [method, setMethod] = useState<EnrichMethod>((p.method as EnrichMethod) ?? "keywords");
  const [enrichName, setEnrichName] = useState(String(p.name ?? ""));
  const [top, setTop] = useState(Number(p.top ?? 5));

  // Join
  const [others, setOthers] = useState<Dataset[] | null>(null);
  const [other, setOther] = useState(String(p.dataset ?? ""));
  const [otherAttrs, setOtherAttrs] = useState<Attribute[] | null>(null);
  const [how, setHow] = useState(String(p.how ?? "left"));
  const [joinKeys, setJoinKeys] = useState<JoinKey[]>((p.keys as JoinKey[]) ?? [{ left: "", right: "" }]);
  const [addCols, setAddCols] = useState<Set<string> | null>(p.columns ? new Set(p.columns as string[]) : null);
  const [prefix, setPrefix] = useState(String(p.prefix ?? ""));
  const [oneMatch, setOneMatch] = useState(p.one_match !== false);
  const joinable = columns.filter((c) => ["string", "number", "date", "boolean"].includes(c.kind) && !c.bq_type.endsWith("[]"));

  const stepsKey = JSON.stringify(props.steps);
  useEffect(() => {
    if (kind !== "flatten") return;
    let live = true;
    const chosen = new Map(((p.fields as TransformField[]) ?? []).map((f) => [f.path, f]));
    api.scriptFields(props.datasetId, props.steps, attribute)
      .then((found) => {
        if (!live) return;
        setFields(found.map((f) => {
          const saved = chosen.get(f.path);
          return { ...f, ...(saved ?? {}), on: chosen.size ? !!saved : true };
        }));
        if (!found.length) setFieldError(`No fields were found in the sampled values of ${attribute}.`);
      })
      .catch((e) => live && setFieldError(e instanceof Error ? e.message : String(e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, attribute, props.datasetId, stepsKey]);

  useEffect(() => {
    if (kind !== "join") return;
    api.search({ sort: "name" }).then((r) => setOthers(r.items.filter((d) => d.id !== props.datasetId && d.status === "ready")))
      .catch(() => setOthers([]));
  }, [kind, props.datasetId]);

  // The other data set's attributes; keys default to attributes with the same name.
  useEffect(() => {
    if (kind !== "join" || !other) { setOtherAttrs(null); return; }
    let live = true;
    api.detail(other).then((d) => {
      if (!live) return;
      setOtherAttrs(d.attributes);
      const names = new Set(d.attributes.map((a) => a.name));
      if (!initial || p.dataset !== other) {
        const shared = joinable.filter((c) => names.has(c.name)).slice(0, 1).map((c) => ({ left: c.name, right: c.name }));
        const keys = shared.length ? shared : [{ left: "", right: "" }];
        setJoinKeys(keys);
        setAddCols(new Set(d.attributes.map((a) => a.name).filter((n) => !keys.some((k) => k.right === n))));
      }
    }).catch(() => live && setOtherAttrs([]));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, other]);

  // Default features: every attribute a prediction can use, except the label.
  useEffect(() => {
    if (kind !== "predict" || initial) return;
    setFeatures(new Set(predictable.filter((c) => c.name !== label).slice(0, MAX_FEATURES).map((c) => c.name)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kind, label]);

  function build(): TransformStep | null {
    switch (kind) {
      case "flatten": {
        const on = (fields ?? []).filter((f) => f.on).map(({ on: _on, ...f }) => f);
        return { kind, attribute, params: { fields: on, keep } };
      }
      case "unnest":
        return { kind, attribute, params: isList ? { position } : { delimiter, position } };
      case "dedupe":
        return { kind, params: { keys: [...keys], keep: keepRecord, ...(keepRecord !== "any" ? { order_by: orderBy } : {}) } };
      case "aggregate":
        return { kind, params: { group_by: [...groupBy], measures } };
      case "validate":
        return useRefinements
          ? { kind, params: { rule: rule.trim() }, condition: props.refinements }
          : { kind, params: { rule: rule.trim(), expression } };
      case "predict":
        return {
          kind,
          params: { label, features: [...features].filter((f) => f !== label), mode: fill ? "fill" : "new" },
          new_attribute: fill ? "" : target.trim(),
        };
      case "join": {
        const otherName = others?.find((d) => d.id === other)?.name ?? String(p.name ?? "");
        return {
          kind,
          params: {
            dataset: other, name: otherName, how, keys: joinKeys.filter((k) => k.left && k.right),
            columns: [...(addCols ?? [])], prefix: prefix.trim(), one_match: oneMatch,
          },
        };
      }
      case "enrich":
        return {
          kind,
          params: { method, source, name: enrichName.trim() || source, ...(method === "keywords" ? { top } : {}) },
        };
      case "extract":
        return {
          kind,
          params: { source, what: what.trim(), mode: fill ? "fill" : "new", ...(fill ? { target: fillTarget } : {}) },
          new_attribute: fill ? "" : target.trim(),
        };
    }
    return null;
  }

  const step = build();
  const canRun = useMemo(() => {
    switch (kind) {
      case "flatten": return !!fields?.some((f) => f.on && f.name.trim());
      case "unnest": return isList || !!delimiter;
      case "dedupe": return keepRecord === "any" || !!orderBy;
      case "aggregate": return measures.length > 0 && measures.every((m) => m.name.trim() && (m.fn === "count" || m.attribute));
      case "validate": return !!rule.trim() && (useRefinements ? props.refinements.length > 0 : !!expression.trim());
      case "predict": return !!label && features.size > 0 && features.size <= MAX_FEATURES;
      case "join": return !!other && joinKeys.some((k) => k.left && k.right) && (addCols?.size ?? 0) > 0;
      case "enrich": return !!source && (method !== "keywords" || (top >= 1 && top <= 20)) && (props.bigquery || method === "keywords");
      case "extract": return !!source && !!what.trim() && (fill ? !!fillTarget && fillTarget !== source : !!target.trim());
    }
    return false;
  }, [kind, fields, isList, delimiter, keepRecord, orderBy, measures, rule, useRefinements, expression, label, features, props.refinements.length, source, what, fill, fillTarget, target, other, joinKeys, addCols, method, top, props.bigquery]);

  function toggle(set: Set<string>, name: string, update: (s: Set<string>) => void) {
    const next = new Set(set);
    if (next.has(name)) next.delete(name); else next.add(name);
    update(next);
  }

  function setMeasure(i: number, change: Partial<Measure>) {
    setMeasures(measures.map((m, j) => {
      if (j !== i) return m;
      const next = { ...m, ...change };
      // Keep the name in step with the measure until the user types their own.
      if (m.name === measureName(m)) next.name = measureName(next);
      return next;
    }));
  }

  const groupable = columns.filter((c) => ["string", "number", "date", "boolean"].includes(c.kind));
  const subtitle = kind === "dedupe" || kind === "aggregate" || kind === "validate" ? "Changes the records"
    : kind === "predict" ? "BigQuery AI.PREDICT" : kind === "extract" ? "BigQuery AI.GENERATE" : kind === "join" ? "Adds attributes from another data set" : kind === "enrich" ? "Adds attributes found in a text attribute" : `${attribute} · ${col?.bq_type ?? ""}`;

  return (
    <div className="step-editor shape-editor">
      <div className="step-editor-main">
        <div className="step-editor-head">
          <h2>{SHAPE_TITLES[kind]}</h2>
          <span className="muted small">{subtitle}</span>
        </div>

        {kind === "flatten" && (
          <div className="form-rows">
            {fields === null && !fieldError && <span className="muted small">Reading the fields in {attribute}…</span>}
            {fieldError && <span className="muted small">{fieldError}</span>}
            {fields && fields.length > 0 && (
              <table className="field-table">
                <thead><tr><th /><th>Field</th><th>New attribute</th><th>Type</th></tr></thead>
                <tbody>
                  {fields.map((f, i) => (
                    <tr key={f.path}>
                      <td>
                        <input type="checkbox" checked={f.on} aria-label={`Use ${f.path}`}
                          onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, on: e.target.checked } : x)))} />
                      </td>
                      <td><code>{f.path}</code>{f.nested && <span className="muted small"> (JSON text)</span>}{f.repeated && <span className="muted small"> (list)</span>}</td>
                      <td>
                        <input value={f.name} aria-label={`Name for ${f.path}`}
                          onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                      </td>
                      <td>
                        {col?.bq_type === "STRING" || col?.bq_type === "JSON" ? (
                          f.nested ? <span className="muted small">STRING</span> : (
                            <select value={f.type} aria-label={`Type for ${f.path}`}
                              onChange={(e) => setFields(fields.map((x, j) => (j === i ? { ...x, type: e.target.value } : x)))}>
                              {JSON_TYPES.map((t) => <option key={t}>{t}</option>)}
                            </select>
                          )
                        ) : <span className="muted small">{f.type}{f.repeated ? "[]" : ""}</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            <label className="check small"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /> Keep {attribute} as well</label>
          </div>
        )}

        {kind === "unnest" && (
          <div className="form-rows">
            <p className="muted small">
              {isList
                ? `Each item in ${attribute} becomes its own record. The other attributes are copied to each record. Records with an empty list are kept once.`
                : `${attribute} is split on the delimiter and each part becomes its own record.`}
            </p>
            <div className="field-row">
              {!isList && <label>Delimiter <input value={delimiter} onChange={(e) => setDelimiter(e.target.value)} /></label>}
              <label className="check"><input type="checkbox" checked={position} onChange={(e) => setPosition(e.target.checked)} /> Add {attribute}_position (1, 2, 3…)</label>
            </div>
          </div>
        )}

        {kind === "dedupe" && (
          <div className="form-rows">
            <p className="muted small">Records count as duplicates when the chosen attributes match. Choose none to compare every attribute.</p>
            <div className="check-grid" role="group" aria-label="Compare attributes">
              {columns.map((c) => (
                <label key={c.name} className="check small">
                  <input type="checkbox" checked={keys.has(c.name)} onChange={() => toggle(keys, c.name, setKeys)} /> {c.name}
                </label>
              ))}
            </div>
            <div className="field-row">
              <label>Keep
                <select value={keepRecord} onChange={(e) => setKeepRecord(e.target.value)}>
                  <option value="any">Any one record</option>
                  <option value="first">The first record</option>
                  <option value="last">The last record</option>
                </select>
              </label>
              {keepRecord !== "any" && (
                <label>Ordered by
                  <select value={orderBy} onChange={(e) => setOrderBy(e.target.value)}>
                    <option value="">Choose…</option>
                    {columns.filter((c) => ORDERABLE.has(c.kind)).map((c) => <option key={c.name}>{c.name}</option>)}
                  </select>
                </label>
              )}
            </div>
          </div>
        )}

        {kind === "aggregate" && (
          <div className="form-rows">
            <p className="muted small">Makes one record for each combination of the group attributes. Only the group attributes and measures are kept.</p>
            <div className="check-grid" role="group" aria-label="Group by">
              {groupable.map((c) => (
                <label key={c.name} className="check small">
                  <input type="checkbox" checked={groupBy.has(c.name)} onChange={() => toggle(groupBy, c.name, setGroupBy)} /> {c.name}
                </label>
              ))}
            </div>
            <table className="field-table">
              <thead><tr><th>Measure</th><th>Of</th><th>Name</th><th /></tr></thead>
              <tbody>
                {measures.map((m, i) => (
                  <tr key={i}>
                    <td>
                      <select value={m.fn} aria-label={`Measure ${i + 1}`} onChange={(e) => setMeasure(i, { fn: e.target.value })}>
                        {MEASURES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                      </select>
                    </td>
                    <td>
                      <select value={m.attribute} aria-label={`Measure ${i + 1} attribute`} onChange={(e) => setMeasure(i, { attribute: e.target.value })}>
                        {m.fn === "count" ? <option value="">All records</option> : <option value="">Choose…</option>}
                        {columns.filter((c) => (m.fn === "sum" || m.fn === "avg" ? c.kind === "number" : groupable.includes(c)))
                          .map((c) => <option key={c.name}>{c.name}</option>)}
                      </select>
                    </td>
                    <td><input value={m.name} aria-label={`Measure ${i + 1} name`} onChange={(e) => setMeasures(measures.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} /></td>
                    <td><button className="link small" onClick={() => setMeasures(measures.filter((_, j) => j !== i))} disabled={measures.length === 1}>Remove</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <button className="link small" onClick={() => setMeasures([...measures, { fn: "sum", attribute: "", name: "sum_records" }])}>Add measure</button>
          </div>
        )}

        {kind === "validate" && (
          <div className="form-rows">
            <p className="muted small">Records that pass the rule are kept. When you create a data set, records that fail go to a second table ending in _errors, with the rule name.</p>
            <div className="field-row">
              <label className="grow">Rule name <input value={rule} onChange={(e) => setRule(e.target.value)} placeholder="Price is positive" /></label>
            </div>
            {props.refinements.length > 0 && (
              <label className="check small">
                <input type="checkbox" checked={useRefinements} onChange={(e) => setUseRefinements(e.target.checked)} />
                Records that match the current refinements pass
              </label>
            )}
            {!useRefinements && (
              <label>Records pass when (BigQuery SQL condition)
                <textarea value={expression} onChange={(e) => setExpression(e.target.value)} rows={3} spellCheck={false}
                  aria-label="Condition" placeholder="price > 0 AND city IS NOT NULL" />
              </label>
            )}
          </div>
        )}

        {kind === "predict" && (
          <div className="form-rows">
            <p className="muted small">
              BigQuery learns from the records where the attribute has a value and predicts it from the chosen attributes.
              The first preview can take up to 2 minutes, and BigQuery charges for the query. This function is in Preview at Google.
            </p>
            <div className="field-row">
              <label>Predict
                <select value={label} onChange={(e) => setLabel(e.target.value)} aria-label="Attribute to predict">
                  <option value="">Choose…</option>
                  {predictable.map((c) => <option key={c.name}>{c.name}</option>)}
                </select>
              </label>
            </div>
            <span className="small">From these attributes ({features.size} of at most {MAX_FEATURES}):</span>
            <div className="check-grid" role="group" aria-label="Predict from">
              {predictable.filter((c) => c.name !== label).map((c) => (
                <label key={c.name} className="check small">
                  <input type="checkbox" checked={features.has(c.name)} onChange={() => toggle(features, c.name, setFeatures)} /> {c.name}
                </label>
              ))}
            </div>
          </div>
        )}

        {kind === "join" && (
          <div className="form-rows">
            <div className="field-row">
              <label>Join with
                <select value={other} onChange={(e) => setOther(e.target.value)} aria-label="Data set to join">
                  <option value="">{others === null ? "Loading…" : "Choose a data set…"}</option>
                  {(others ?? []).map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
                </select>
              </label>
            </div>
            {other && otherAttrs && <>
              <span className="small">Match records where:</span>
              {joinKeys.map((k, i) => (
                <div className="field-row join-key" key={i}>
                  <select value={k.left} aria-label={`Key ${i + 1} in this data set`}
                    onChange={(e) => setJoinKeys(joinKeys.map((x, j) => j === i ? { ...x, left: e.target.value } : x))}>
                    <option value="">This data set…</option>
                    {joinable.map((c) => <option key={c.name}>{c.name}</option>)}
                  </select>
                  <span>=</span>
                  <select value={k.right} aria-label={`Key ${i + 1} in the other data set`}
                    onChange={(e) => {
                      const right = e.target.value;
                      setJoinKeys(joinKeys.map((x, j) => j === i ? { ...x, right } : x));
                      if (addCols?.has(right)) { const next = new Set(addCols); next.delete(right); setAddCols(next); }
                    }}>
                    <option value="">Other data set…</option>
                    {otherAttrs.filter((a) => !a.bq_type.endsWith("[]")).map((a) => <option key={a.name}>{a.name}</option>)}
                  </select>
                  {joinKeys.length > 1 && (
                    <button type="button" className="link small" onClick={() => setJoinKeys(joinKeys.filter((_, j) => j !== i))}>Remove</button>
                  )}
                </div>
              ))}
              {joinKeys.length < MAX_JOIN_KEYS && (
                <button type="button" className="link small" onClick={() => setJoinKeys([...joinKeys, { left: "", right: "" }])}>+ Another key</button>
              )}
              <span className="small">Attributes to add ({addCols?.size ?? 0}):</span>
              <div className="check-grid" role="group" aria-label="Attributes to add">
                {otherAttrs.map((a) => (
                  <label key={a.name} className="check small">
                    <input type="checkbox" checked={addCols?.has(a.name) ?? false}
                      onChange={() => toggle(addCols ?? new Set(), a.name, setAddCols)} /> {a.name}
                  </label>
                ))}
              </div>
            </>}
          </div>
        )}

        {kind === "extract" && (
          <div className="form-rows">
            <p className="muted small">
              A language model in BigQuery reads each value and returns the part you describe, such as
              "customer name" or "city". Records where it finds nothing are left empty. It runs once for each record:
              the first preview can take a minute or two, and Google charges for each call.
            </p>
            <div className="field-row">
              <label>Extract
                <input value={what} onChange={(e) => setWhat(e.target.value)} aria-label="What to extract"
                  placeholder="customer name" maxLength={300} />
              </label>
              <label>from
                <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Text to extract from">
                  <option value="">Choose…</option>
                  {texts.map((c) => <option key={c.name}>{c.name}</option>)}
                </select>
              </label>
            </div>
          </div>
        )}

        {kind === "enrich" && (
          <div className="form-rows">
            <div className="field-row">
              <label>Text to enrich
                <select value={source} onChange={(e) => setSource(e.target.value)} aria-label="Text to enrich">
                  <option value="">Choose…</option>
                  {texts.map((c) => <option key={c.name}>{c.name}</option>)}
                </select>
              </label>
              <label>Name new attributes after
                <input value={enrichName} onChange={(e) => setEnrichName(e.target.value)} placeholder={source || "text"}
                  aria-label="Name new attributes after" />
              </label>
              {method === "keywords" && (
                <label>Terms per record
                  <input type="number" min={1} max={20} value={top} onChange={(e) => setTop(Number(e.target.value) || 0)} aria-label="Terms per record" />
                </label>
              )}
            </div>
            <div className="enrich-methods" role="radiogroup" aria-label="Find">
              {ENRICH_METHODS.map((m) => (
                <label key={m.value} className={`enrich-method${!props.bigquery && m.model ? " disabled" : ""}`}>
                  <input type="radio" name="enrich-method" checked={method === m.value} disabled={!props.bigquery && m.model}
                    onChange={() => setMethod(m.value)} />
                  <span><strong>{m.label}</strong> <span className="muted small">{m.detail}</span></span>
                </label>
              ))}
            </div>
            {source && (
              <p className="muted small">Adds {enrichOutputs(method, enrichName.trim() || source).join(", ")}.</p>
            )}
            {method !== "keywords" && (
              <p className="muted small">
                {props.bigquery
                  ? "A Gemini model in BigQuery (AI.GENERATE) reads each text once. The first preview can take a minute or two, and Google charges for each call. Check a sample of the results."
                  : "Language, sentiment and places need BigQuery. They are not available in local mode."}
              </p>
            )}
          </div>
        )}

        {(props.error || props.effect) && (
          <div className={`editor-status${props.error ? " error" : ""}`}>{props.error || props.effect}</div>
        )}
      </div>

      <div className="step-editor-side">
        {kind === "predict" && (
          <div className="radio-row">
            <label><input type="radio" checked={fill} onChange={() => setFill(true)} /> Fill missing values of {label || "the attribute"}</label>
            <label><input type="radio" checked={!fill} onChange={() => setFill(false)} /> Create a new attribute</label>
            {!fill && <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder={`predicted_${label}`} aria-label="New attribute name" />}
          </div>
        )}
        {kind === "join" && (
          <div className="radio-row">
            <label><input type="radio" checked={how === "left"} onChange={() => setHow("left")} /> Keep all records here</label>
            <label><input type="radio" checked={how === "inner"} onChange={() => setHow("inner")} /> Keep matching records only</label>
            <label><input type="radio" checked={how === "full"} onChange={() => setHow("full")} /> Keep all records from both</label>
            <label className="check small" title="If several records in the other data set match, use one of them, so records here are not repeated">
              <input type="checkbox" checked={oneMatch} onChange={(e) => setOneMatch(e.target.checked)} /> One match per record
            </label>
            <input value={prefix} onChange={(e) => setPrefix(e.target.value)} placeholder="Prefix for new names (optional)" aria-label="Prefix" />
          </div>
        )}
        {kind === "extract" && (
          <div className="radio-row">
            <label><input type="radio" checked={fill} onChange={() => setFill(true)} /> Fill missing values of</label>
            {fill && (
              <select value={fillTarget} onChange={(e) => setFillTarget(e.target.value)} aria-label="Attribute to fill">
                <option value="">Choose…</option>
                {texts.filter((c) => c.name !== source).map((c) => <option key={c.name}>{c.name}</option>)}
              </select>
            )}
            <label><input type="radio" checked={!fill} onChange={() => setFill(false)} /> Create a new attribute</label>
            {!fill && <input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="customer_name" aria-label="New attribute name" />}
          </div>
        )}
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
