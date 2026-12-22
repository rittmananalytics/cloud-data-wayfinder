import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { api, Attribute, ChartResult, Refinement, SavedChart } from "../api";
import Icon from "../components/Icon";
import ChartView from "./ChartView";
import AddToDashboard from "../dashboards/AddToDashboard";
import { useMappableNames } from "./maps";
import ChartTypes, { GrainPicker } from "./ChartTypes";
import { AGG_LABELS, AGGREGATES, ChartChoices, ChartType, chartConfig, chartFor, chartTitle, readChart } from "./chartPick";

export const SCRATCHPAD_MAX = 4;

export type ScratchpadState = ChartChoices;

interface Props {
  datasetId: string;
  datasetName: string;
  attrs: Attribute[];
  state: ScratchpadState;
  refinements: Refinement[];
  onChange: (s: ScratchpadState) => void;
  onLoad: (s: ScratchpadState, refinements: Refinement[]) => void;
}

export default function ChartPanel({ datasetId, datasetName, attrs, state, refinements, onChange, onLoad }: Props) {
  const byName = useMemo(() => new Map(attrs.map((a) => [a.name, a])), [attrs]);
  const selected = state.attributes.map((n) => byName.get(n)).filter((a): a is Attribute => !!a);
  const mappable = useMappableNames(selected);
  const { options, option } = useMemo(() => chartFor(state, byName, mappable), [state, byName, mappable]);
  const [shown, setShown] = useState<{ result: ChartResult; type: ChartType; dims: number; key: string } | null>(null);
  const result = shown?.result ?? null;
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [saved, setSaved] = useState<SavedChart[]>([]);
  const [showSql, setShowSql] = useState(false);
  const [toPage, setToPage] = useState(false);
  const [width, setWidth] = useState(800);
  const ref = useRef<HTMLDivElement>(null);
  const specKey = JSON.stringify([option?.spec, refinements]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(320, el.clientWidth - 2)));
    ro.observe(el);
    return () => ro.disconnect();
  }, [selected.length > 0]);

  useEffect(() => {
    api.charts(datasetId).then(setSaved).catch(() => setSaved([]));
  }, [datasetId]);

  useEffect(() => {
    if (!option) { setShown(null); return; }
    const type = option.type;
    const dims = type === "scatter" ? 0 : option.spec.dimensions.length;
    let live = true;
    setLoading(true);
    setError("");
    api.chart(datasetId, option.spec, refinements)
      .then((r) => live && setShown({ result: r, type, dims, key: specKey }))
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, specKey]);

  async function save() {
    if (!option) return;
    const title = window.prompt("Chart title", selected.map((a) => a.name).join(" by "));
    if (!title) return;
    await api.saveChart(datasetId, title, { ...chartConfig(option, state), type: option.type, refinements });
    setSaved(await api.charts(datasetId));
  }

  const nums = selected.filter((a) => a.kind === "number");
  return (
    <section className="scratchpad">
      <div className="scratch-head">
        <h2>Chart</h2>
        <div className="scratch-attrs">
          {selected.map((a) => (
            <span key={a.name} className="chip">
              {a.name}
              {!state.fixed && a.kind === "number" && option?.type !== "scatter" && option?.spec.measures.some((m) => m.attribute === a.name) && (
                <select
                  value={state.aggs[a.name] ?? "sum"}
                  onChange={(e) => onChange({ ...state, aggs: { ...state.aggs, [a.name]: e.target.value } })}
                  aria-label={`Aggregate for ${a.name}`}
                >
                  {AGGREGATES.map((g) => <option key={g} value={g}>{AGG_LABELS[g]}</option>)}
                </select>
              )}
              {!state.fixed && a.kind === "date" && option?.spec.dimensions.some((d) => d.attribute === a.name) && (
                <GrainPicker name={a.name} value={state.grains?.[a.name]} onChange={(g) => onChange({ ...state, grains: { ...state.grains, [a.name]: g } })} />
              )}
              <button onClick={() => onChange({ ...state, attributes: state.attributes.filter((n) => n !== a.name), type: undefined, fixed: undefined })} aria-label={`Remove ${a.name}`}>×</button>
            </span>
          ))}
          {!selected.length && (
            <span className="muted small">Add up to {SCRATCHPAD_MAX} columns with the chart button on a tile.</span>
          )}
        </div>
        {saved.length > 0 && (
          <select
            className="saved-select"
            value=""
            onChange={(e) => {
              const c = saved.find((s) => String(s.id) === e.target.value);
              if (c) onLoad(readChart(c.config, byName, mappable), (c.config.refinements as Refinement[]) ?? []);
            }}
            aria-label="Open a saved chart"
          >
            <option value="">Saved charts ({saved.length})</option>
            {saved.map((s) => <option key={s.id} value={s.id}>{s.title}</option>)}
          </select>
        )}
        {selected.length > 0 && (
          <>
            <button className="btn small" onClick={save} disabled={!result}><Icon name="save" size={14} /> Save chart</button>
            <button className="btn small" onClick={() => setToPage(true)} disabled={!result}><Icon name="layout" size={14} /> Add to dashboard</button>
            <button className="link small" onClick={() => onChange({ attributes: [], aggs: {} })}>Clear</button>
          </>
        )}
      </div>
      {selected.length > 0 && (
        <div className="scratch-body" ref={ref}>
          <ChartTypes options={options} option={option} choices={state} onChange={onChange}>
            {nums.length > 0 && option?.type === "scatter" && <span className="muted small">Scatter uses up to {2000} sampled rows.</span>}
            {result && <button className="link small sql-toggle" onClick={() => setShowSql(!showSql)}>{showSql ? "Hide SQL" : "Show SQL"}</button>}
          </ChartTypes>
          {showSql && result && <pre className="sql">{result.sql}</pre>}
          {error && <div className="error">{error}</div>}
          {loading && !result && <div className="muted">Loading…</div>}
          {shown && (
            <div className={loading ? "loading-fade" : ""}>
              {/* Line, area and column share one query, so a type change redraws without a new query. */}
              <ChartView result={shown.result} type={shown.key === specKey && option ? option.type : shown.type} dims={shown.dims} width={width}
                ordered={["date", "number"].includes(byName.get(option?.spec.dimensions[0]?.attribute ?? "")?.kind ?? "")} />
            </div>
          )}
        </div>
      )}
      {toPage && option && (
        <AddToDashboard datasetId={datasetId} datasetName={datasetName} title={chartTitle(option.spec)}
          config={chartConfig(option, state)}
          onClose={() => setToPage(false)} />
      )}
    </section>
  );
}
