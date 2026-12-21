import { FormEvent, useEffect, useMemo, useState } from "react";
import { api, Attribute, ChartResult, Refinement, SavedChart } from "../api";
import Icon from "../components/Icon";
import { Popover, usePopClose } from "../components/ui";
import AddToDashboard from "../dashboards/AddToDashboard";
import { applyPick, refinementForGroup, setRefinement } from "../filters/filters";
import ChartSentence from "./ChartSentence";
import ChartTypes from "./ChartTypes";
import ChartView from "./ChartView";
import { ChartState, ChartType, chartChoices, chartTitle, pickChoice, ROWS, stacks, toChartState, toConfig } from "./charts";
import { useMappableNames } from "./maps";
import { useWidth } from "./useWidth";

function SaveForm({ title, onSave }: { title: string; onSave: (title: string) => Promise<void> }) {
  const [name, setName] = useState(title);
  const [error, setError] = useState("");
  const close = usePopClose();
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (name.trim()) onSave(name.trim()).then(close).catch((x) => setError(String(x.message ?? x)));
  };
  return (
    <form className="pop-form" onSubmit={submit}>
      <label className="field">Chart name<input autoFocus value={name} onChange={(e) => setName(e.target.value)} /></label>
      {error && <p className="error small">{error}</p>}
      <button type="submit" className="btn primary small" disabled={!name.trim()}>Save</button>
    </form>
  );
}

function SavedList({ charts, onOpen, onDelete }: { charts: SavedChart[]; onOpen: (c: SavedChart) => void; onDelete: (c: SavedChart) => void }) {
  const close = usePopClose();
  return (
    <ul className="saved-list" aria-label="Saved charts">
      {charts.map((c) => (
        <li key={c.id}>
          <button type="button" className="menu-item" onClick={() => { close(); onOpen(c); }}><Icon name="chart" size={16} /><span>{c.title}</span></button>
          <button type="button" className="icon-btn" aria-label={`Delete ${c.title}`} onClick={() => onDelete(c)}><Icon name="trash" size={15} /></button>
        </li>
      ))}
    </ul>
  );
}

/** Build a chart as a sentence, choose how it is drawn, then save it or put it on a dashboard. */
export default function ChartTab({ datasetId, datasetName, attrs, state, refinements, onChange, onOpen }: {
  datasetId: string;
  datasetName: string;
  /** Columns over all rows. */
  attrs: Attribute[];
  state: ChartState;
  refinements: Refinement[];
  onChange: (state: ChartState, refinements: Refinement[]) => void;
  /** Open a saved chart with the filters it was saved with. */
  onOpen: (state: ChartState, refinements: Refinement[]) => void;
}) {
  const columns = useMemo(() => new Map(attrs.map((a) => [a.name, a])), [attrs]);
  const mappable = useMappableNames(attrs);
  const choices = useMemo(() => chartChoices(state, columns, mappable), [state, columns, mappable]);
  const choice = pickChoice(state, choices, columns);
  const spec = choice.spec!;
  const [shown, setShown] = useState<{ result: ChartResult; type: ChartType; query: string } | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<SavedChart[]>([]);
  const [sql, setSql] = useState(false);
  const [adding, setAdding] = useState(false);
  const [ref, width] = useWidth(800);
  const query = JSON.stringify([spec, refinements]);

  const loadSaved = () => api.charts(datasetId).then(setSaved).catch(() => setSaved([]));
  useEffect(() => { loadSaved(); }, [datasetId]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    api.chart(datasetId, spec, refinements)
      .then((result) => live && setShown({ result, type: choice.type, query }))
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, query]);

  // Types that share a query redraw at once. Others wait for the new rows.
  const drawn = shown && (shown.query === query ? choice.type : shown.type);
  const result = shown?.result;
  const infos = result?.dimensions ?? [];
  const grains = Object.fromEntries(infos.filter((d) => d.grain).map((d) => [d.attribute, d.grain!]));
  const pickable = drawn !== "scatter" && shown?.query === query;
  const set = (s: ChartState) => onChange(s, refinements);
  const height = Math.max(300, Math.min(460, Math.round(width * 0.5)));

  return (
    <>
      <div className="panel sentence-bar">
        <ChartSentence attrs={attrs} state={state} type={choice.type} grains={grains} onChange={set} />
        <div className="row-actions">
          {state.groups.length === 2 && (
            <button type="button" className="btn small ghost" onClick={() => set({ ...state, groups: [state.groups[1], state.groups[0]] })}><Icon name="swap" size={15} />Swap</button>
          )}
          <button type="button" className="btn small ghost" onClick={() => set({ measures: [ROWS], groups: [] })}>Clear</button>
        </div>
      </div>
      <div className="chart-split">
        <section className="panel chart-panel" aria-label="Chart">
          <div className="chart-panel-head">
            <h2>{chartTitle(spec)}</h2>
            <div className="row-actions">
              <button type="button" className={`btn small ghost${sql ? " on" : ""}`} aria-pressed={sql} disabled={!result} onClick={() => setSql(!sql)}><Icon name="code" size={15} />{sql ? "Hide SQL" : "Show SQL"}</button>
              {saved.length > 0 && (
                <Popover className="btn small" align="right" panelLabel="Saved charts" button={<>Saved ({saved.length})<Icon name="chevron" size={14} /></>}>
                  <SavedList charts={saved} onDelete={(c) => api.deleteChart(c.id).then(loadSaved)}
                    onOpen={(c) => onOpen(toChartState(c.config, columns), (c.config.refinements as Refinement[]) ?? [])} />
                </Popover>
              )}
              <Popover className="btn small" align="right" pad width={280} panelLabel="Save chart" disabled={!result} button={<><Icon name="save" size={15} />Save chart</>}>
                <SaveForm title={chartTitle(spec)} onSave={async (title) => {
                  await api.saveChart(datasetId, title, { ...toConfig(state, choice), refinements });
                  await loadSaved();
                }} />
              </Popover>
              <button type="button" className="btn small primary" disabled={!result} onClick={() => setAdding(true)}><Icon name="dashboard" size={15} />Add to dashboard</button>
            </div>
          </div>
          {sql && result && <pre className="sql-box">{result.sql}</pre>}
          {error && <p className="error">{error}</p>}
          <div className={`chart-area${loading && result ? " loading-fade" : ""}`} ref={ref}>
            {!result && loading && <p className="muted">Loading…</p>}
            {result && drawn && (
              <ChartView result={result} type={drawn} dims={drawn === "scatter" ? 0 : infos.length} width={width} height={height} stacked={stacks(spec)}
                ordered={infos[0]?.kind !== "value"}
                onPick={pickable && state.groups.length ? (values) => onChange(state, applyPick(refinements, infos, values)) : undefined}
                onPickRange={(a, b) => {
                  const from = infos[0] && refinementForGroup(infos[0], a);
                  const to = infos[0] && refinementForGroup(infos[0], b);
                  if (from && to) onChange(state, setRefinement(refinements, { ...from, hi: to.hi, inclusive: to.inclusive }));
                }} />
            )}
          </div>
          {pickable && state.groups.length > 0 && drawn !== "timeline" && <p className="muted small">Click part of the chart to filter to it.</p>}
        </section>
        <aside className="panel chart-side" aria-label="Chart type">
          <h2 className="small-title">Chart type</h2>
          <ChartTypes choices={choices} value={choice.type} onChange={(type) => set({ ...state, type })} />
          {choice.type === "scatter" && <p className="muted small">Draws up to 2,000 rows.</p>}
        </aside>
      </div>
      {adding && (
        <AddToDashboard datasetId={datasetId} datasetName={datasetName} title={chartTitle(spec)} config={toConfig(state, choice)} onClose={() => setAdding(false)} />
      )}
    </>
  );
}
