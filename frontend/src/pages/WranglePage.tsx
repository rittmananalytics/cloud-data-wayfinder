import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import {
  api, ApiError, DatasetDetail, Refinement, TransformColumn, TransformPreview, TransformRun, TransformStep,
  TransformSuggestion,
} from "../api";
import Icon from "../components/Icon";
import { formatNumber, formatValue, KIND_LABELS, percent, filterLabel } from "../analyze/format";
import { useSession } from "../auth/session";
import AssistPanel from "../wrangle/AssistPanel";
import ColumnMenu from "../wrangle/ColumnMenu";
import ScheduleBox from "../wrangle/ScheduleBox";
import ShapeEditor, { enrichOutputs, SHAPE_KINDS, ShapeKind } from "../wrangle/ShapeEditor";
import StepEditor, { EditorKind } from "../wrangle/StepEditor";

const TYPE_BADGE: Record<string, string> = { string: "abc", number: "#", date: "date", boolean: "t/f", geo: "geo", list: "[ ]", other: "?" };
const RUN_POLL_MS = 4000;

interface EditorState {
  kind: EditorKind | ShapeKind;
  attribute: string;
  // Index of the step being changed, when editing an existing step.
  index?: number;
}

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function errorText(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

/** Attributes a step writes, for highlighting grid columns. */
function touched(step: TransformStep | null | undefined): string[] {
  if (!step) return [];
  if (["filter", "validate", "dedupe", "aggregate"].includes(step.kind)) return [];
  if (step.kind === "flatten") return ((step.params?.fields as { name: string }[]) ?? []).map((f) => f.name);
  if (step.kind === "predict") {
    const label = String(step.params?.label ?? "");
    return [step.params?.mode === "fill" ? label : step.new_attribute || `predicted_${label}`];
  }
  if (step.kind === "join") {
    return ((step.params?.columns as string[]) ?? []).map((c) => `${step.params?.prefix ?? ""}${c}`);
  }
  if (step.kind === "enrich") {
    const p = step.params ?? {};
    return enrichOutputs(String(p.method ?? ""), String(p.name || p.source || ""));
  }
  if (step.kind === "extract") {
    return [step.params?.mode === "fill" ? String(step.params?.target ?? "") : step.new_attribute || ""].filter(Boolean);
  }
  return [step.new_attribute || step.attribute || ""].filter(Boolean);
}

function effectText(step: TransformStep | undefined, effect: TransformPreview["effect"]): string {
  if (!step || !effect) return "";
  const records = (n: number) => `${n.toLocaleString()} row${n === 1 ? "" : "s"}`;
  if (effect.removed !== undefined && step.kind === "validate") return `${records(effect.removed)} fail the rule`;
  if (effect.removed !== undefined && step.kind === "dedupe") return `${records(effect.removed)} removed as duplicates`;
  if (effect.records_after !== undefined) return `${records(effect.records_before ?? 0)} became ${records(effect.records_after)}`;
  if (effect.removed !== undefined) return `${effect.removed.toLocaleString()} row${effect.removed === 1 ? "" : "s"} removed`;
  if (effect.filled !== undefined) return `${effect.filled.toLocaleString()} values filled`;
  if (effect.changed !== undefined) return `${effect.changed.toLocaleString()} value${effect.changed === 1 ? "" : "s"} changed`;
  return "";
}

function showSpaces(s: string): string {
  return s.replace(/ /g, "·").replace(/\t/g, "→");
}

const EDITED = new Set<string>(["custom", "group", "bin", "split", "replace", "rename", "fill_null", ...SHAPE_KINDS]);

/** The form that a step opens in, or null for a step with nothing to fill in. */
function editorFor(s: TransformStep): EditorKind | ShapeKind | null {
  if (s.kind === "convert") return s.params?.format ? "convert" : null;
  return EDITED.has(s.kind) ? (s.kind as EditorKind | ShapeKind) : null;
}

export default function WranglePage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const [fromList] = useState((state as { from?: string } | null)?.from === "wrangles");
  const refinements = useMemo(() => parse<Refinement[]>(params.get("r"), []), [params]);

  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [steps, setSteps] = useState<TransformStep[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [committed, setCommitted] = useState(0);
  const [history, setHistory] = useState<TransformStep[][]>([]);
  const [effects, setEffects] = useState<Record<number, string>>({});
  const [runs, setRuns] = useState<TransformRun[]>([]);
  const [loaded, setLoaded] = useState(false);

  const [preview, setPreview] = useState<TransformPreview | null>(null);
  // Columns after the saved script, without the step being previewed.
  const [scriptColumns, setScriptColumns] = useState<TransformColumn[]>([]);
  const [pending, setPending] = useState<TransformStep | null>(null);
  const [pendingEffect, setPendingEffect] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState("");
  const [badStep, setBadStep] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const [menu, setMenu] = useState<string | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [whitespace, setWhitespace] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [creating, setCreating] = useState(false);
  const [newName, setNewName] = useState("");
  const [newDesc, setNewDesc] = useState("");
  const [sqlxRun, setSqlxRun] = useState<TransformRun | null>(null);
  const [bigquery, setBigquery] = useState(false);
  const [suggestions, setSuggestions] = useState<TransformSuggestion[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [showSuggestions, setShowSuggestions] = useState(true);
  const { llm } = useSession();
  const lastAdded = useRef<number | null>(null);
  const gridRef = useRef<HTMLDivElement>(null);

  // Bring the attribute a preview or a new step changes into view.
  useEffect(() => {
    const wrap = gridRef.current;
    const th = wrap?.querySelector<HTMLElement>("th.preview, th.changed");
    if (!wrap || !th) return;
    const left = th.offsetLeft;
    if (left < wrap.scrollLeft || left + th.offsetWidth > wrap.scrollLeft + wrap.clientWidth) {
      wrap.scrollTo({ left: Math.max(0, left - wrap.clientWidth / 3), behavior: "smooth" });
    }
  }, [preview]);

  const setRefinements = useCallback((r: Refinement[]) => {
    const next = new URLSearchParams(params);
    if (r.length) next.set("r", JSON.stringify(r)); else next.delete("r");
    setParams(next);
  }, [params, setParams]);

  useEffect(() => {
    api.health().then((h) => setBigquery(h.warehouse !== "local")).catch(() => setBigquery(false));
  }, []);

  // Suggested steps for the data after the saved script.
  const stepsKey = JSON.stringify(steps);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    const t = window.setTimeout(() => {
      api.scriptSuggestions(id, steps)
        .then((s) => live && setSuggestions(s))
        .catch(() => live && setSuggestions([]));
    }, 400);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stepsKey, loaded]);

  useEffect(() => {
    api.detail(id).then((d) => {
      setDs(d);
      setNewName(`${d.id.split(".").pop() ?? "data"}_clean`.replace(/[^A-Za-z0-9_]/g, "_"));
    }).catch((e) => setError(errorText(e)));
    api.script(id).then((s) => {
      setSteps(s.steps);
      setLabels(s.labels);
      setCommitted(s.committed_steps);
      setRuns(s.runs);
      setLoaded(true);
    }).catch((e) => setError(errorText(e)));
  }, [id]);

  // Preview: the saved script plus the step being edited, with refinements applied to the output.
  const runSteps = useMemo(() => (pending ? [...steps, pending] : steps), [steps, pending]);
  const previewKey = JSON.stringify([runSteps, refinements]);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    const measure = !!pending || lastAdded.current !== null;
    setLoading(true);
    const t = window.setTimeout(() => {
      api.previewScript(id, runSteps, refinements, measure)
        .then((p) => {
          if (!live) return;
          setPreview(p);
          if (!pending) setScriptColumns(p.columns);
          setError("");
          setEditorError("");
          setBadStep(null);
          if (pending) setPendingEffect(effectText(pending, p.effect));
          else if (lastAdded.current !== null) {
            const i = lastAdded.current;
            const text = effectText(steps[i], p.effect);
            if (text) setEffects((e) => ({ ...e, [i]: text }));
            lastAdded.current = null;
          }
        })
        .catch((e) => {
          if (!live) return;
          const msg = errorText(e);
          const step = e instanceof ApiError ? e.step : undefined;
          if (pending && (step === undefined || step === steps.length)) setEditorError(msg);
          else { setError(msg); if (step !== undefined) setBadStep(step); }
        })
        .finally(() => live && setLoading(false));
    }, 150);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, previewKey, loaded]);

  // Poll Dataform runs that are still going.
  useEffect(() => {
    const running = runs.filter((r) => r.state === "running");
    if (!running.length) return;
    const t = window.setTimeout(async () => {
      const updated = await Promise.all(running.map((r) => api.transformRun(r.id).catch(() => r)));
      setRuns((all) => all.map((r) => updated.find((u) => u.id === r.id) ?? r));
    }, RUN_POLL_MS);
    return () => window.clearTimeout(t);
  }, [runs]);

  async function apply(next: TransformStep[], opts: { added?: boolean } = {}) {
    setBusy(true);
    try {
      const saved = await api.saveScript(id, next);
      setHistory((h) => [...h, steps]);
      if (opts.added) lastAdded.current = next.length - 1;
      // Effects are kept by index, so drop those after the first change.
      const firstChange = next.findIndex((s, i) => JSON.stringify(s) !== JSON.stringify(steps[i]));
      if (firstChange >= 0) setEffects((e) => Object.fromEntries(Object.entries(e).filter(([k]) => Number(k) < firstChange)));
      setSteps(saved.steps);
      setLabels(saved.labels);
      setCommitted(saved.committed_steps);
      setError("");
      setBadStep(null);
      return true;
    } catch (e) {
      const step = e instanceof ApiError ? e.step : undefined;
      setError(step !== undefined ? `Step ${step + 1}: ${errorText(e)}` : errorText(e));
      return false;
    } finally {
      setBusy(false);
    }
  }

  async function addQuick(step: TransformStep) {
    setNotice("");
    await apply([...steps, step], { added: true });
  }

  function openEditor(kind: EditorKind | ShapeKind, attribute: string, index?: number) {
    setEditor({ kind, attribute, index });
    setPending(null);
    setPendingEffect("");
    setEditorError("");
    setMenu(null);
  }

  function closeEditor() {
    setEditor(null);
    setPending(null);
    setPendingEffect("");
    setEditorError("");
  }

  async function addFromEditor(step: TransformStep) {
    const next = editor?.index !== undefined
      ? steps.map((s, i) => (i === editor.index ? step : s))
      : [...steps, step];
    setPending(null);
    if (await apply(next, { added: editor?.index === undefined })) closeEditor();
  }

  function editStep(i: number) {
    const s = steps[i];
    const kind = editorFor(s);
    if (!kind) return;
    setEditor({ kind, attribute: s.attribute || s.new_attribute || String(s.params?.label ?? s.params?.source ?? ""), index: i });
    setPending(null);
  }

  async function undo() {
    const prev = history[history.length - 1];
    if (!prev) return;
    setBusy(true);
    try {
      const saved = await api.saveScript(id, prev);
      setHistory((h) => h.slice(0, -1));
      setSteps(saved.steps);
      setLabels(saved.labels);
      setCommitted(saved.committed_steps);
      setEffects({});
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function move(i: number, dir: -1 | 1) {
    const j = i + dir;
    if (j < 0 || j >= steps.length) return;
    const next = [...steps];
    [next[i], next[j]] = [next[j], next[i]];
    apply(next);
  }

  async function commit() {
    setBusy(true);
    setNotice("");
    try {
      const s = await api.commitScript(id, steps);
      setCommitted(s.committed_steps);
      setNotice(steps.length
        ? `Analyze and dashboards now show this data set after ${steps.length} step${steps.length > 1 ? "s" : ""}.`
        : "Analyze and dashboards show the source data again.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function createDataset() {
    setBusy(true);
    try {
      const run = await api.createFromScript(id, steps, newName.trim(), newDesc.trim());
      setRuns((r) => [run, ...r]);
      setCreating(false);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function filterRecords(mode: "delete" | "keep") {
    if (!refinements.length) return;
    const step: TransformStep = { kind: "filter", params: { mode }, condition: refinements };
    apply([...steps, step], { added: true }).then((ok) => ok && setRefinements([]));
  }

  function refineOn(col: TransformColumn, value: unknown) {
    if (col.kind === "list" || col.kind === "geo") return;
    let r: Refinement;
    if (value === null || value === undefined) r = { attribute: col.name, op: "null" };
    else if (col.kind === "date") return;
    else r = { attribute: col.name, op: "in", values: [value as string | number | boolean] };
    setRefinements([...refinements.filter((x) => x.attribute !== col.name), r]);
  }

  if (error && !preview && !ds) return <div className="page-message error">{error}</div>;
  if (!ds) return <div className="page-message">Loading…</div>;

  const columns = preview?.columns ?? [];
  const highlightPending = new Set(touched(pending));
  const lastIndex = steps.length - 1;
  const highlightLast = new Set(!pending && lastIndex >= 0 && effects[lastIndex] !== undefined ? touched(steps[lastIndex]) : []);
  const latestRun = runs[0];
  const total = preview?.total ?? 0;
  const exploreLink = `/datasets/${encodeURIComponent(id)}/analyze${refinements.length ? `?r=${encodeURIComponent(JSON.stringify(refinements))}` : ""}`;

  return (
    <div className="transform">
      <div className="explore-header">
        <Link to={fromList ? "/wrangles" : "/"} className="back-link"><Icon name="back" size={16} /> {fromList ? "Wrangles" : "Library"}</Link>
        <h1>{ds.name}</h1>
        <div className="explore-counts">
          <span><strong>{total.toLocaleString()}</strong> of {(ds.sample_rows ?? 0).toLocaleString()} sampled rows</span>
          {ds.num_rows !== null && ds.num_rows !== ds.sample_rows && <span className="muted">({formatNumber(ds.num_rows ?? 0)} in source)</span>}
          <span className="muted">{columns.length} columns</span>
          {loading && <span className="muted">Updating…</span>}
        </div>
        <div className="mode-tabs">
          <Link to={exploreLink} className="mode-tab"><Icon name="grid" size={15} /> Analyze</Link>
          <span className="active"><Icon name="wrench" size={15} /> Wrangle</span>
        </div>
      </div>

      <div className="refine-bar">
        <span className="refine-label">Filtered by</span>
        {refinements.length === 0 && <span className="muted small">Nothing yet. Click a value in the grid to filter.</span>}
        {refinements.map((r, i) => (
          <span key={`${r.attribute}${i}`} className="chip refine-chip">
            <strong>{r.attribute}:</strong> {filterLabel(r)}
            <button onClick={() => setRefinements(refinements.filter((_, j) => j !== i))} aria-label={`Remove filter on ${r.attribute}`}>×</button>
          </span>
        ))}
        {refinements.length > 0 && <button className="link small" onClick={() => setRefinements([])}>Clear all</button>}
        {refinements.length > 0 && preview && <span className="muted small refine-share">{percent(total, ds.sample_rows ?? total)} of sampled rows</span>}
      </div>

      <div className="transform-body">
        <div className="transform-main">
          {editor && SHAPE_KINDS.includes(editor.kind as ShapeKind) && (
            <ShapeEditor
              key={`${editor.kind}:${editor.attribute}:${editor.index ?? "new"}`}
              datasetId={id}
              kind={editor.kind as ShapeKind}
              attribute={editor.attribute}
              columns={scriptColumns}
              steps={editor.index !== undefined ? steps.slice(0, editor.index) : steps}
              refinements={refinements}
              bigquery={bigquery}
              initial={editor.index !== undefined ? steps[editor.index] : undefined}
              busy={busy || loading}
              error={editorError}
              effect={pending ? (loading ? "Previewing…" : pendingEffect ? `Preview: ${pendingEffect}` : "Preview shown in the grid") : ""}
              onPreview={(s) => { setEditorError(""); setPending(s); }}
              onAdd={addFromEditor}
              onCancel={closeEditor}
            />
          )}
          {editor && !SHAPE_KINDS.includes(editor.kind as ShapeKind) && (
            <StepEditor
              key={`${editor.kind}:${editor.attribute}:${editor.index ?? "new"}`}
              datasetId={id}
              kind={editor.kind as EditorKind}
              attribute={editor.attribute}
              columns={scriptColumns}
              steps={editor.index !== undefined ? steps.slice(0, editor.index) : steps}
              refinements={refinements}
              initial={editor.index !== undefined ? steps[editor.index] : undefined}
              busy={busy || loading}
              error={editorError}
              effect={pending ? (loading ? "Previewing…" : pendingEffect ? `Preview: ${pendingEffect}` : "Preview shown in the grid") : ""}
              onPreview={(s) => { setEditorError(""); setPending(s); }}
              onAdd={addFromEditor}
              onCancel={closeEditor}
            />
          )}

          {error && <div className="page-message error inline-error">{error}</div>}
          {notice && <div className="notice">{notice}</div>}

          {llm && !editor && (
            <AssistPanel datasetId={id} steps={steps} busy={busy}
              onPreview={(s) => setPending(s)}
              onAdd={async (list) => {
                setNotice("");
                return apply([...steps, ...list], { added: true });
              }} />
          )}

          {suggestions.filter((x) => !dismissed.has(x.id)).length > 0 && (
            <div className="suggestions">
              <button className="suggestions-head" onClick={() => setShowSuggestions(!showSuggestions)} aria-expanded={showSuggestions}>
                <Icon name="wrench" size={14} /> Suggestions ({suggestions.filter((x) => !dismissed.has(x.id)).length})
                <span className="muted small">Found by checking the sample. No AI is used.</span>
              </button>
              {showSuggestions && (
                <ul className="suggestion-list">
                  {suggestions.filter((x) => !dismissed.has(x.id)).map((x) => (
                    <li key={x.id} className="suggestion-card">
                      <div>
                        <strong>{x.title}</strong>
                        <span className="muted small">{x.detail}</span>
                      </div>
                      {x.step ? (
                        <button className="btn small primary" disabled={busy} aria-label={`Apply: ${x.title}`}
                          onClick={() => x.step && addQuick(x.step)}>Apply</button>
                      ) : (
                        <button className="btn small" aria-label={`Open: ${x.title}`}
                          onClick={() => openEditor(x.editor as ShapeKind, x.attribute)}>Open…</button>
                      )}
                      <button className="icon-btn" aria-label={`Dismiss: ${x.title}`}
                        onClick={() => setDismissed(new Set([...dismissed, x.id]))}><Icon name="close" size={14} /></button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}

          <div className="grid-toolbar">
            <h2>Data grid</h2>
            {pending ? <span className="muted small"><span className="swatch preview" /> Preview: highlighted columns change</span>
              : <span className="muted small">First {preview?.rows.length ?? 0} rows of the sample after the steps</span>}
            <div className="spacer" />
            <button className={`toggle${whitespace ? " on" : ""}`} onClick={() => setWhitespace(!whitespace)}>Show whitespace</button>
            <button className="toggle" onClick={() => openEditor("custom", "")}><Icon name="plus" size={14} /> Add column</button>
            <button className="toggle" onClick={() => openEditor("dedupe", "")}>Remove duplicates</button>
            <button className="toggle" onClick={() => openEditor("aggregate", "")}>Aggregate</button>
            <button className="toggle" onClick={() => openEditor("validate", "")}>Validation rule</button>
            <button className="toggle" onClick={() => openEditor("join", "")}>Join</button>
            <button className="toggle" onClick={() => openEditor("enrich", "")}>Enrich text</button>
            {bigquery && <button className="toggle" onClick={() => openEditor("predict", "")}>Predict</button>}
            {bigquery && <button className="toggle" onClick={() => openEditor("extract", "")}>Extract from text</button>}
            <button className="toggle" disabled={!refinements.length || busy} onClick={() => filterRecords("delete")}
              title={refinements.length ? "Delete the rows that match the filters" : "Filter the data first"}>Delete rows</button>
            <button className="toggle" disabled={!refinements.length || busy} onClick={() => filterRecords("keep")}
              title={refinements.length ? "Keep only the rows that match the filters" : "Filter the data first"}>Keep rows</button>
            <div className="view-switch">
              <button className={view === "grid" ? "active" : ""} onClick={() => setView("grid")} title="Grid" aria-label="Grid"><Icon name="table" size={16} /></button>
              <button className={view === "list" ? "active" : ""} onClick={() => setView("list")} title="Column list" aria-label="Column list"><Icon name="list" size={16} /></button>
            </div>
          </div>

          {view === "grid" ? (
            <div className="data-grid-wrap" ref={gridRef}>
              <table className="data-grid">
                <thead>
                  <tr>
                    {columns.map((c) => {
                      const present = total ? (total - c.nulls) / total : 0;
                      const cls = highlightPending.has(c.name) ? " preview" : highlightLast.has(c.name) ? " changed" : "";
                      return (
                        <th key={c.name} className={cls}>
                          <div className="col-head">
                            <span className="type-badge" title={c.bq_type}>{TYPE_BADGE[c.kind] ?? "?"}</span>
                            <span className="col-name" title={c.name}>{c.name}</span>
                            <button className="icon-btn col-menu-btn" onClick={() => setMenu(menu === c.name ? null : c.name)}
                              aria-label={`Change ${c.name}`} aria-haspopup="menu" aria-expanded={menu === c.name}>
                              <Icon name="chevron" size={14} />
                            </button>
                          </div>
                          <div className="fill-bar" title={`${percent(total - c.nulls, total)} present`}>
                            <span style={{ width: `${present * 100}%` }} />
                          </div>
                          {menu === c.name && (
                            <ColumnMenu column={c} bigquery={bigquery} onClose={() => setMenu(null)}
                              onQuick={addQuick} onEditor={(k) => openEditor(k, c.name)} />
                          )}
                        </th>
                      );
                    })}
                  </tr>
                </thead>
                <tbody>
                  {(preview?.rows ?? []).map((row, i) => (
                    <tr key={i}>
                      {columns.map((c) => {
                        const v = row[c.name];
                        const cls = highlightPending.has(c.name) ? "preview" : highlightLast.has(c.name) ? "changed" : "";
                        let text = v === null || v === undefined ? "" : typeof v === "object" ? JSON.stringify(v) : formatValue(v);
                        if (c.kind === "number" && typeof v === "number") text = String(v);
                        if (whitespace && typeof v === "string") text = showSpaces(v);
                        return (
                          <td key={c.name} className={`${cls}${c.kind === "number" ? " num" : ""}${v === null || v === undefined ? " missing" : ""}`}
                            onClick={() => refineOn(c, v)} title={c.kind === "date" ? undefined : "Click to filter on this value"}>
                            {text}
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
              {preview && !preview.rows.length && <div className="page-message">No rows.</div>}
            </div>
          ) : (
            <div className="attr-table-wrap">
              <table className="attr-table">
                <thead><tr><th>Column</th><th>Type</th><th>BigQuery type</th><th>Present</th><th>Unique values (approx.)</th><th /></tr></thead>
                <tbody>
                  {columns.map((c) => (
                    <tr key={c.name} className={highlightPending.has(c.name) ? "preview" : ""}>
                      <td className="attr-name">{c.name}</td>
                      <td>{KIND_LABELS[c.kind] ?? c.kind}</td>
                      <td className="muted">{c.bq_type}</td>
                      <td className="num">{percent(total - c.nulls, total)}</td>
                      <td className="num">{c.distinct?.toLocaleString() ?? ""}</td>
                      <td style={{ position: "relative" }}>
                        <button className="btn small" onClick={() => setMenu(menu === c.name ? null : c.name)} aria-label={`Change ${c.name}`}>Change <Icon name="chevron" size={12} /></button>
                        {menu === c.name && <ColumnMenu column={c} bigquery={bigquery} onClose={() => setMenu(null)} onQuick={addQuick} onEditor={(k) => openEditor(k, c.name)} />}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <aside className="script-panel">
          <h2>Steps</h2>
          <p className="muted small">These run on the {(ds.sample_rows ?? 0).toLocaleString()}-row sample. Publish a data set to run them on all {formatNumber(ds.num_rows ?? 0)} rows.</p>
          {steps.length === 0 && !pending && <p className="muted small script-empty">No steps yet. Open a column's menu to add one.</p>}
          <ol className="script-steps">
            {steps.map((s, i) => (
              <li key={i} className={`${i === badStep ? "bad" : ""}${editor?.index === i ? " editing" : ""}`}>
                <div className="step-line">
                  <span className="step-label">{labels[i] ?? s.kind}</span>
                  {i < committed && <span className="step-tag" title="Analyze and dashboards use this step">in use</span>}
                </div>
                {effects[i] && <div className="muted small">{effects[i]}</div>}
                <div className="step-actions">
                  <button className="icon-btn" onClick={() => move(i, -1)} disabled={i === 0 || busy} aria-label="Move up"><Icon name="up" size={13} /></button>
                  <button className="icon-btn" onClick={() => move(i, 1)} disabled={i === steps.length - 1 || busy} aria-label="Move down"><Icon name="down" size={13} /></button>
                  <button className="link small" onClick={() => editStep(i)} hidden={!editorFor(s)}>Edit</button>
                  <button className="icon-btn" onClick={() => apply(steps.filter((_, j) => j !== i))} disabled={busy} aria-label="Delete step"><Icon name="trash" size={13} /></button>
                </div>
              </li>
            ))}
            {pending && (
              <li className="pending">
                <div className="step-line"><span className="step-label">New step</span><span className="step-tag preview">preview</span></div>
              </li>
            )}
          </ol>
          <div className="script-buttons">
            <button className="btn small" onClick={undo} disabled={!history.length || busy}><Icon name="undo" size={13} /> Undo</button>
            <button className="btn small" onClick={() => setShowSql(!showSql)}><Icon name="code" size={13} /> {showSql ? "Hide SQL" : "Show SQL"}</button>
          </div>
          {showSql && preview && <pre className="sql-box">{preview.sql}</pre>}

          <div className="spacer" />
          <button className="btn wide" onClick={commit} title="Show these steps in Analyze and on dashboards, without making a new table"
            disabled={busy || (!steps.length && committed === 0)}>
            Use in Analyze only
          </button>
          {committed > 0 && <p className="muted small">Analyze uses {committed === steps.length ? "all" : `the first ${committed} of`} {steps.length} {steps.length === 1 ? "step" : "steps"}.</p>}
          <button className="btn primary wide" onClick={() => setCreating(true)} disabled={busy || !steps.length}>Publish data set…</button>

          {creating && (
            <div className="create-box">
              <label>Name <input value={newName} onChange={(e) => setNewName(e.target.value)} /></label>
              <label>Description <input value={newDesc} onChange={(e) => setNewDesc(e.target.value)} placeholder="Optional" /></label>
              <p className="muted small">Runs the steps on the full source table with Dataform. The new data set is added to the Library when the run finishes.</p>
              <div className="editor-buttons">
                <button className="btn small" onClick={() => setCreating(false)}>Cancel</button>
                <button className="btn small primary" onClick={createDataset} disabled={busy || !newName.trim()}>Publish</button>
              </div>
            </div>
          )}

          <div className="dataform-box">
            <h3>Published data set</h3>
            {latestRun ? (
              <>
                <code>{latestRun.sqlx_path}</code>
                <div className={`run-state ${latestRun.state}`}>
                  {latestRun.state === "running" && "Running…"}
                  {latestRun.state === "starting" && "Starting…"}
                  {latestRun.state === "succeeded" && <>Published. <Link to={`/datasets/${encodeURIComponent(latestRun.target_table)}/analyze`}>Analyze {latestRun.name}</Link></>}
                  {latestRun.state === "failed" && <>Failed: {latestRun.error}</>}
                  {latestRun.state === "cancelled" && "Cancelled"}
                </div>
                <button className="link small" onClick={() => setSqlxRun(sqlxRun ? null : latestRun)}>{sqlxRun ? "Hide SQLX" : "Show SQLX"}</button>
                {sqlxRun && <pre className="sql-box">{sqlxRun.sqlx}</pre>}
                {runs.length > 1 && <p className="muted small">{runs.length - 1} earlier run{runs.length > 2 ? "s" : ""}</p>}
                {runs.some((r) => r.state === "succeeded" && r.target_table === latestRun.target_table) && (
                  <ScheduleBox table={latestRun.target_table} onRun={(run) => setRuns((r) => [run, ...r])} />
                )}
              </>
            ) : <p className="muted small">Not published yet.</p>}
          </div>
        </aside>
      </div>
    </div>
  );
}
