import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import {
  api, ApiError, DatasetDetail, plural, Refinement, TransformColumn, TransformPreview, TransformRun, TransformStep, TransformSuggestion,
} from "../api";
import { useSession } from "../auth/session";
import DatasetSwitcher from "../components/DatasetSwitcher";
import Icon from "../components/Icon";
import { MenuItem, PageHead, Popover } from "../components/ui";
import FilterTrail, { useTrail } from "../filters/FilterTrail";
import { replaceFilter } from "../filters/filters";
import { sourceLabel } from "../library/source";
import { useRecordWork } from "../workspace";
import AssistPanel from "../wrangle/AssistPanel";
import ColumnPanel from "../wrangle/ColumnPanel";
import { asAttribute, loadColumn } from "../wrangle/columnValues";
import Grid, { ColumnTable } from "../wrangle/Grid";
import PublishPanel, { RunState } from "../wrangle/PublishPanel";
import ShapeEditor, { SHAPE_KINDS, ShapeKind } from "../wrangle/ShapeEditor";
import StepEditor, { EDITOR_TITLES, EditorKind } from "../wrangle/StepEditor";
import Steps from "../wrangle/Steps";
import { effectText, touched } from "../wrangle/words";

const RUN_POLL_MS = 4000;
const PREVIEW_DELAY_MS = 150;
const SUGGEST_DELAY_MS = 400;

type Kind = EditorKind | ShapeKind;
const isShape = (k: Kind): k is ShapeKind => SHAPE_KINDS.includes(k as ShapeKind);
/** Forms that need the width of the grid. The others open beside it, under the column. */
const isWide = (k: Kind) => k === "custom" || isShape(k);

interface EditorState {
  kind: Kind;
  attribute: string;
  /** Position of the step being changed. Absent for a new step. */
  index?: number;
}

interface Tool {
  kind: Kind;
  label: string;
  icon: string;
  bigquery?: boolean;
}

const TOOLS: Tool[] = [
  { kind: "custom", label: "Add column", icon: "plus" },
  { kind: "join", label: "Join", icon: "link" },
  { kind: "aggregate", label: "Group", icon: "layout" },
  { kind: "dedupe", label: "Remove duplicates", icon: "table" },
  { kind: "validate", label: "Check rows", icon: "check" },
  { kind: "enrich", label: "Enrich text", icon: "tag" },
  { kind: "extract", label: "Extract text", icon: "text", bigquery: true },
  { kind: "predict", label: "Predict", icon: "trend", bigquery: true },
];

const EDITABLE: Kind[] = ["custom", "group", "bin", "split", "replace", "rename", "fill_null", ...SHAPE_KINDS];

function editorFor(s: TransformStep): Kind | null {
  if (s.kind === "convert") return s.params?.format ? "convert" : null;
  return EDITABLE.find((k) => k === s.kind) ?? null;
}

const errorText = (e: unknown) => (e instanceof Error ? e.message : String(e));

function parseFilters(raw: string | null): Refinement[] {
  try {
    return raw ? JSON.parse(raw) as Refinement[] : [];
  } catch {
    return [];
  }
}

/** Changes to one data set, as an ordered list of steps shown against its first rows. */
export default function WranglePage() {
  const { id = "" } = useParams();
  // A new data set starts the page again.
  return <Wrangle key={id} id={id} />;
}

function Wrangle({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const rawFilters = params.get("r");
  const refinements = useMemo(() => parseFilters(rawFilters), [rawFilters]);
  const { llm } = useSession();

  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [steps, setSteps] = useState<TransformStep[]>([]);
  const [labels, setLabels] = useState<string[]>([]);
  const [committed, setCommitted] = useState(0);
  const [history, setHistory] = useState<TransformStep[][]>([]);
  const [effects, setEffects] = useState<Record<number, string>>({});
  const [runs, setRuns] = useState<TransformRun[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [bigquery, setBigquery] = useState(false);

  const [preview, setPreview] = useState<TransformPreview | null>(null);
  // Columns after the saved steps, without the step being previewed.
  const [stepColumns, setStepColumns] = useState<TransformColumn[]>([]);
  const [pending, setPending] = useState<TransformStep | null>(null);
  const [pendingEffect, setPendingEffect] = useState("");
  const [editor, setEditor] = useState<EditorState | null>(null);
  const [editorError, setEditorError] = useState("");
  const [badStep, setBadStep] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"grid" | "list">("grid");
  const [spaces, setSpaces] = useState(false);
  const [showSql, setShowSql] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [describing, setDescribing] = useState(false);
  const [suggestions, setSuggestions] = useState<TransformSuggestion[]>([]);
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [allSuggestions, setAllSuggestions] = useState(false);
  // Steps whose last step has been added but not measured yet. A preview that was already on its
  // way for other steps must not clear this.
  const toMeasure = useRef<string | null>(null);

  const setRefinements = useCallback((r: Refinement[]) => {
    setParams((now) => {
      const next = new URLSearchParams(now);
      if (r.length) next.set("r", JSON.stringify(r)); else next.delete("r");
      return next;
    });
  }, [setParams]);

  useEffect(() => {
    api.health().then((h) => setBigquery(h.warehouse !== "local")).catch(() => setBigquery(false));
    api.detail(id).then(setDs).catch((e) => setError(errorText(e)));
    api.script(id).then((s) => {
      setSteps(s.steps);
      setLabels(s.labels);
      setCommitted(s.committed_steps);
      setRuns(s.runs);
      setLoaded(true);
    }).catch((e) => setError(errorText(e)));
  }, [id]);

  const stepsKey = JSON.stringify(steps);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    const t = window.setTimeout(() => {
      api.scriptSuggestions(id, steps).then((s) => live && setSuggestions(s)).catch(() => live && setSuggestions([]));
    }, SUGGEST_DELAY_MS);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, stepsKey, loaded]);

  // Preview: the saved steps and the one being written, with the filters applied to the result.
  const runSteps = useMemo(() => {
    if (!pending) return steps;
    return editor?.index === undefined ? [...steps, pending] : steps.map((s, i) => (i === editor.index ? pending : s));
  }, [steps, pending, editor?.index]);
  const previewKey = JSON.stringify([runSteps, refinements]);
  useEffect(() => {
    if (!loaded) return;
    let live = true;
    const adding = !!pending && editor?.index === undefined;
    const measured = toMeasure.current === stepsKey && !pending;
    setLoading(true);
    const t = window.setTimeout(() => {
      api.previewScript(id, runSteps, refinements, adding || measured)
        .then((p) => {
          if (!live) return;
          setPreview(p);
          setError("");
          setEditorError("");
          setBadStep(null);
          if (pending) setPendingEffect(adding ? effectText(pending, p.effect) : "");
          else setStepColumns(p.columns);
          if (measured) {
            const i = steps.length - 1;
            const text = effectText(steps[i], p.effect);
            if (text) setEffects((e) => ({ ...e, [i]: text }));
            toMeasure.current = null;
          }
        })
        .catch((e) => {
          if (!live) return;
          const step = e instanceof ApiError ? e.step : undefined;
          if (pending && (step === undefined || step === (editor?.index ?? steps.length))) setEditorError(errorText(e));
          else { setError(errorText(e)); setBadStep(step ?? null); }
        })
        .finally(() => live && setLoading(false));
    }, PREVIEW_DELAY_MS);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, previewKey, loaded]);

  const { trail, loading: counting } = useTrail(loaded ? JSON.stringify([id, stepsKey, refinements]) : "", () =>
    (loaded ? api.scriptTrail(id, steps, refinements) : Promise.reject(new Error("not loaded"))));

  // Follow Dataform runs that are still going.
  useEffect(() => {
    const going = runs.filter((r) => r.state === "running" || r.state === "starting");
    if (!going.length) return;
    const t = window.setTimeout(async () => {
      const now = await Promise.all(going.map((r) => api.transformRun(r.id).catch(() => r)));
      setRuns((all) => all.map((r) => now.find((u) => u.id === r.id) ?? r));
    }, RUN_POLL_MS);
    return () => window.clearTimeout(t);
  }, [runs]);

  const attrs = useMemo(() => stepColumns.map(asAttribute), [stepColumns]);
  const search = params.toString();
  useRecordWork(ds && loaded ? {
    module: "wrangle", ref: id, detail: steps.length ? plural(steps.length, "step") : "No steps yet",
    path: `/datasets/${encodeURIComponent(id)}/wrangle${search ? `?${search}` : ""}`,
  } : null);

  function closeEditor() {
    setEditor(null);
    setPending(null);
    setPendingEffect("");
    setEditorError("");
  }

  async function apply(next: TransformStep[], opts: { added?: boolean } = {}) {
    setBusy(true);
    setNotice("");
    try {
      const saved = await api.saveScript(id, next);
      setHistory((h) => [...h, steps]);
      if (opts.added) toMeasure.current = JSON.stringify(saved.steps);
      // Effects are kept by position, so drop those from the first change on.
      const from = next.findIndex((s, i) => JSON.stringify(s) !== JSON.stringify(steps[i]));
      const keep = from < 0 ? next.length : from;
      setEffects((e) => Object.fromEntries(Object.entries(e).filter(([k]) => Number(k) < keep)));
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

  const add = (step: TransformStep) => {
    closeEditor();
    return apply([...steps, step], { added: true });
  };

  function open(kind: Kind, attribute = "", index?: number) {
    closeEditor();
    setPublishing(false);
    setDescribing(false);
    setEditor({ kind, attribute, index });
    setSelected(isWide(kind) ? null : attribute);
  }

  function editStep(i: number) {
    const s = steps[i];
    const kind = editorFor(s);
    if (kind) open(kind, s.attribute || s.new_attribute || String(s.params?.label ?? s.params?.source ?? ""), i);
  }

  async function addFromEditor(step: TransformStep) {
    const i = editor?.index;
    const next = i === undefined ? [...steps, step] : steps.map((s, j) => (j === i ? step : s));
    setPending(null);
    if (await apply(next, { added: i === undefined })) closeEditor();
  }

  async function undo() {
    const before = history[history.length - 1];
    if (!before) return;
    setBusy(true);
    closeEditor();
    try {
      const saved = await api.saveScript(id, before);
      setHistory((h) => h.slice(0, -1));
      setSteps(saved.steps);
      setLabels(saved.labels);
      setCommitted(saved.committed_steps);
      setEffects({});
      setError("");
      setBadStep(null);
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  function move(i: number, by: -1 | 1) {
    const next = [...steps];
    [next[i], next[i + by]] = [next[i + by], next[i]];
    closeEditor();
    apply(next);
  }

  async function useInAnalyze() {
    setBusy(true);
    setNotice("");
    try {
      const s = await api.commitScript(id, steps);
      setCommitted(s.committed_steps);
      setNotice(steps.length ? `Analyze and dashboards now show this data set after ${plural(steps.length, "step")}.` : "Analyze and dashboards show the source data again.");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function publish(name: string, description: string) {
    setBusy(true);
    try {
      const run = await api.createFromScript(id, steps, name, description);
      setRuns((r) => [run, ...r]);
      setError("");
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  }

  async function filterRows(mode: "delete" | "keep") {
    if (await add({ kind: "filter", params: { mode }, condition: refinements })) setRefinements([]);
  }

  function filterTo(c: TransformColumn, value: unknown) {
    const r: Refinement = value === null || value === undefined
      ? { attribute: c.name, op: "null" } : { attribute: c.name, op: "in", values: [value as string | number | boolean] };
    setRefinements(replaceFilter(refinements, c.name, r));
  }

  if (!ds || !preview) {
    return <div className={`page-message${error ? " error" : ""}`}>{error || "Loading…"}</div>;
  }

  const last = steps.length - 1;
  const previewed = new Set(touched(pending));
  const changed = new Set(!pending && last >= 0 ? touched(steps[last]) : []);
  const column = stepColumns.find((c) => c.name === selected);
  const tools = TOOLS.filter((t) => bigquery || !t.bigquery);
  const tips = suggestions.filter((s) => !dismissed.has(s.id));
  const wide = editor && isWide(editor.kind);
  const latest = runs[0] as TransformRun | undefined;
  const analyze = `/datasets/${encodeURIComponent(id)}/analyze${refinements.length ? `?r=${encodeURIComponent(JSON.stringify(refinements))}` : ""}`;

  const form = editor && {
    key: `${editor.kind}:${editor.attribute}:${editor.index ?? "new"}`,
    props: {
      datasetId: id, attribute: editor.attribute, columns: stepColumns, refinements,
      steps: editor.index === undefined ? steps : steps.slice(0, editor.index),
      initial: editor.index === undefined ? undefined : steps[editor.index],
      busy: busy || loading, error: editorError,
      effect: !pending ? "" : loading ? "Previewing…" : pendingEffect ? `Preview: ${pendingEffect}` : "Preview shown in the grid",
      onPreview: (s: TransformStep) => { setEditorError(""); setPending(s); },
      onAdd: addFromEditor, onCancel: closeEditor,
    },
  };
  const narrowForm = editor && form && !isWide(editor.kind)
    ? <StepEditor key={form.key} kind={editor.kind as EditorKind} {...form.props} /> : null;

  const table = { preview, previewed, changed, selected, onSelect: (name: string) => { if (editor && !wide) closeEditor(); setSelected(name); } };
  const suggestion = (s: TransformSuggestion) => (
    <li key={s.id} className="tip">
      <Icon name="bolt" size={16} />
      <span className="tip-text"><strong>{s.title}</strong> <span className="muted">{s.detail}</span></span>
      {s.step
        ? <button type="button" className="btn small soft" disabled={busy} aria-label={`Apply: ${s.title}`} onClick={() => s.step && add(s.step)}>Apply</button>
        : <button type="button" className="btn small soft" aria-label={`Open: ${s.title}`} onClick={() => open(s.editor as Kind, s.attribute)}>Open</button>}
      <button type="button" className="btn small ghost" aria-label={`Dismiss: ${s.title}`} onClick={() => setDismissed(new Set([...dismissed, s.id]))}>Dismiss</button>
    </li>
  );

  return (
    <div className="wrangle">
      <PageHead title={<DatasetSwitcher id={id} name={ds.name} module="wrangle" />}
        below={
          <FilterTrail start={steps.length ? `All rows after ${plural(steps.length, "step")}` : "All rows"} attrs={attrs} refinements={refinements}
            load={(name) => loadColumn(id, steps, stepColumns.find((c) => c.name === name)!)} trail={trail} loading={counting} onChange={setRefinements}>
            {refinements.length > 0 && (
              <div className="row-actions">
                <button type="button" className="btn small" disabled={busy} onClick={() => filterRows("keep")}>Keep these rows</button>
                <button type="button" className="btn small" disabled={busy} onClick={() => filterRows("delete")}>Remove these rows</button>
              </div>
            )}
          </FilterTrail>
        }>
        <Link className="btn" to={analyze}><Icon name="trend" size={16} />Open in Analyze</Link>
      </PageHead>

      <div className={`wrangle-body${column || narrowForm ? " with-column" : ""}`}>
        <Steps source={ds.name} sourceNote={`${sourceLabel(ds)}, sample of ${plural(ds.sample_rows ?? 0, "row")}`}
          steps={steps} labels={labels} effects={effects} bad={badStep} editing={editor?.index} previewing={!!pending && editor?.index === undefined}
          busy={busy} canUndo={history.length > 0} sqlShown={showSql} onUndo={undo} onSql={() => setShowSql(!showSql)}
          onEdit={editStep} canEdit={(s) => !!editorFor(s)} onMove={move}
          onDelete={(i) => { closeEditor(); apply(steps.filter((_, j) => j !== i)); }}
          add={
            <Popover className="link" role="menu" panelLabel="Add a step" button="Add a step">
              {tools.map((t) => <MenuItem key={t.kind} icon={t.icon} onClick={() => open(t.kind)}>{t.label}</MenuItem>)}
              {llm && <MenuItem icon="sparkle" onClick={() => { closeEditor(); setPublishing(false); setDescribing(true); }}>Describe a change</MenuItem>}
              <p className="muted small panel-foot">Choose a column in the grid for steps that change that column.</p>
            </Popover>
          }>
          <p className="muted small">Result: {plural(trail?.total ?? preview.total, "row")}, {plural(stepColumns.length, "column")}</p>
          <button type="button" className="btn primary" disabled={!steps.length}
            onClick={() => { closeEditor(); setSelected(null); setPublishing(true); }}><Icon name="upload" size={16} />Publish data set</button>
          <button type="button" className="btn ghost" onClick={useInAnalyze} disabled={busy || (!steps.length && !committed)}
            title="Show these steps in Analyze and on dashboards, without making a new table"><Icon name="trend" size={16} />Use in Analyze only</button>
          {committed > 0 && <p className="muted small">Analyze uses {committed === steps.length ? "all" : `the first ${committed} of`} {plural(steps.length, "step")}.</p>}
          {latest && !publishing && <p className="small"><RunState run={latest} /></p>}
        </Steps>

        <main className="panel wrangle-main">
          {publishing ? (
            <>
              {error && <p className="inline-error" role="alert">{error}</p>}
              <PublishPanel steps={steps.length} rows={ds.num_rows} runs={runs} busy={busy} onPublish={publish}
                suggestedName={`${id.split(".").pop() ?? "data"}_clean`.replace(/\W/g, "_")}
                onRun={(run) => setRuns((r) => [run, ...r])} onClose={() => setPublishing(false)} />
            </>
          ) : (
            <>
              {wide && form ? (isShape(editor.kind)
                ? <ShapeEditor key={form.key} kind={editor.kind} bigquery={bigquery} {...form.props} />
                : <StepEditor key={form.key} kind={editor.kind} {...form.props} />
              ) : (
                <div className="wrangle-tools" role="toolbar" aria-label="Add a step">
                  {tools.map((t, i) => (
                    <button key={t.kind} type="button" className={`btn small ${i ? "ghost" : "soft"}`} onClick={() => open(t.kind)}><Icon name={t.icon} size={15} />{t.label}</button>
                  ))}
                  {llm && <button type="button" className={`btn small ghost${describing ? " on" : ""}`} aria-pressed={describing} onClick={() => { setPending(null); setDescribing(!describing); }}><Icon name="sparkle" size={15} />Describe a change</button>}
                  <span className="spacer" />
                  <Popover className="icon-btn" role="menu" align="right" label="Grid options" button={<Icon name="more" size={18} />}>
                    <MenuItem icon="text" onClick={() => setSpaces(!spaces)}>{spaces ? "Hide spaces" : "Show spaces in text"}</MenuItem>
                    <MenuItem icon={view === "grid" ? "list" : "table"} onClick={() => setView(view === "grid" ? "list" : "grid")}>{view === "grid" ? "Show a list of columns" : "Show the rows"}</MenuItem>
                  </Popover>
                </div>
              )}
              {describing && !wide && (
                <AssistPanel datasetId={id} steps={steps} busy={busy} onClose={() => setDescribing(false)} onPreview={setPending}
                  onAdd={(list) => apply([...steps, ...list], { added: true })} />
              )}
              {error && <p className="inline-error" role="alert">{error}</p>}
              {notice && <p className="notice" role="status">{notice}</p>}
              {tips.length > 0 && !wide && (
                <div className="tips">
                  <ul aria-label="Suggestions">{(allSuggestions ? tips : tips.slice(0, 1)).map(suggestion)}</ul>
                  {tips.length > 1 && (
                    <button type="button" className="link small" aria-expanded={allSuggestions} onClick={() => setAllSuggestions(!allSuggestions)}>
                      {allSuggestions ? "Show one" : plural(tips.length - 1, "more suggestion")}
                    </button>
                  )}
                </div>
              )}
              {showSql && <pre className="sql-box" aria-label="SQL for these steps">{preview.sql}</pre>}
              {view === "grid" ? <Grid {...table} spaces={spaces} onValue={filterTo} /> : <ColumnTable {...table} />}
              <p className="grid-foot muted small" aria-live="polite">
                {loading ? "Updating…" : pending ? "Preview. The columns that change are tinted."
                  : `First ${plural(preview.rows.length, "row")} of the sample.${changed.size ? " Columns from the last step are tinted." : ""}`}
              </p>
            </>
          )}
        </main>

        {column ? (
          <ColumnPanel key={column.name} column={column} total={preview.total} bigquery={bigquery} busy={busy}
            open={editor && editor.attribute === column.name ? editor.kind : null}
            form={editor?.attribute === column.name ? narrowForm : null}
            onStep={add} onEditor={(kind) => (editor?.kind === kind && editor.attribute === column.name ? closeEditor() : open(kind, column.name))}
            onClose={() => { if (!wide) closeEditor(); setSelected(null); }} />
        ) : narrowForm && editor && (
          // The step's column has gone or been renamed by a later step.
          <aside className="panel column-panel" aria-label={EDITOR_TITLES[editor.kind as EditorKind]}>
            <div className="column-panel-head"><h2>{EDITOR_TITLES[editor.kind as EditorKind]}: {editor.attribute}</h2></div>
            <div className="column-form">{narrowForm}</div>
          </aside>
        )}
      </div>
    </div>
  );
}
