import { useEffect, useMemo, useState } from "react";
import { Attribute, ChartResult, ChartSpec, PageComponent, RecordsResult, Refinement } from "../api";
import ChartView from "../analyze/ChartView";
import { AGG_LABELS, ChartType } from "../analyze/chartPick";
import { formatNumber, formatValue, percent } from "../analyze/format";
import { MapChart, PointBaseMap } from "../analyze/maps";
import { applyPick, refinementForGroup, selectedValues, setRefinement, toggleContains, toggleValue } from "./filters";
import { useSource } from "./source";

export interface Metric {
  agg: string;
  attribute: string | null;
}

export interface BodyProps {
  component: PageComponent;
  attrs: Attribute[];
  baseAttrs: Attribute[];
  refinements: Refinement[];
  /** Refinements from linked data sets: used in queries, never edited here. */
  linked?: Refinement[];
  width: number;
  height: number;
  /** Absent where people look but cannot filter. */
  onRefine?: (refs: Refinement[]) => void;
}

export const COMPONENT_LABELS: Record<string, string> = {
  chart: "Chart",
  summary: "Numbers",
  table: "Table",
  pivot: "Pivot table",
  tagcloud: "Words",
  map: "Map",
  container: "Container",
};

export function metricLabel(m: Metric): string {
  if (m.agg === "count" && !m.attribute) return "Rows";
  return `${AGG_LABELS[m.agg] ?? m.agg} of ${m.attribute}`;
}

/** Runs a query when its key changes. Keeps the last result while the next one loads. */
function useQuery<T>(key: string, run: () => Promise<T>): { data: T | null; error: string; loading: boolean } {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  useEffect(() => {
    let live = true;
    setLoading(true);
    setError("");
    run()
      .then((r) => live && setData(r))
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { data, error, loading };
}

function Status({ error, loading, empty }: { error: string; loading: boolean; empty: boolean }) {
  if (error) return <div className="error small">{error}</div>;
  if (loading && empty) return <div className="muted small">Loading…</div>;
  return null;
}

// Chart

function ChartBody({ component, baseAttrs, refinements, linked = [], width, height, onRefine }: BodyProps) {
  const source = useSource();
  const spec = component.config.spec as ChartSpec | undefined;
  const type = (component.config.chart_type as ChartType) ?? "column";
  const q = [...refinements, ...linked];
  const key = JSON.stringify([component.dataset_id, spec, q]);
  const { data: shown, error, loading } = useQuery(key, () => source.chart(component, spec!, q).then((result) => ({ result, spec: spec!, type })));
  if (!spec) return <div className="chart-empty">Choose columns for this chart.</div>;
  // Until the next result arrives, the last one keeps its own type: a box plot cannot draw averages.
  const data = shown?.result;
  const drawnSpec = shown?.spec ?? spec;
  const drawn = !shown || JSON.stringify(shown.spec) === JSON.stringify(spec) ? type : shown.type;
  const dims = drawn === "scatter" ? 0 : drawnSpec.dimensions.length;
  const first = baseAttrs.find((a) => a.name === drawnSpec.dimensions[0]?.attribute);
  return (
    <div className={loading && data ? "loading-fade" : ""}>
      <Status error={error} loading={loading} empty={!data} />
      {data && (
        <ChartView result={data} type={drawn} dims={dims} width={width} height={height}
          ordered={first?.kind === "date" || first?.kind === "number"}
          onPick={drawn === "scatter" || !onRefine ? undefined : (values) => onRefine(applyPick(refinements, data.dimensions ?? [], values))}
          onPickRange={!onRefine ? undefined : (firstValue, lastValue) => {
            const info = data.dimensions?.[0];
            const a = info && refinementForGroup(info, firstValue);
            const b = info && refinementForGroup(info, lastValue);
            if (a && b && a.op === "range" && b.op === "range") onRefine(setRefinement(refinements, { ...a, hi: b.hi, inclusive: b.inclusive }));
          }} />
      )}
    </div>
  );
}

// Summary bar

function SummaryBody({ component, refinements, linked = [] }: BodyProps) {
  const source = useSource();
  const metrics = (component.config.metrics as Metric[] | undefined) ?? [{ agg: "count", attribute: null }];
  const spec: ChartSpec = { type: "grouped", dimensions: [], measures: metrics };
  const q = [...refinements, ...linked];
  const key = JSON.stringify([component.dataset_id, metrics, q]);
  const refined = useQuery<ChartResult>(key, () => source.chart(component, spec, q));
  const baseKey = JSON.stringify([component.dataset_id, metrics, q.length > 0]);
  const base = useQuery<ChartResult | null>(baseKey, () => (q.length ? source.chart(component, spec, []) : Promise.resolve(null)));
  const row = refined.data?.rows[0] ?? [];
  const baseRow = q.length ? base.data?.rows[0] : undefined;
  return (
    <div className="summary-bar">
      <Status error={refined.error} loading={refined.loading} empty={!refined.data} />
      {refined.data && metrics.map((m, i) => {
        const v = Number(row[i]);
        const b = baseRow ? Number(baseRow[i]) : NaN;
        const share = ["count", "sum", "count_distinct"].includes(m.agg) && isFinite(b) && b > 0;
        return (
          <div className="metric" key={i}>
            <span className="metric-label">{metricLabel(m)}</span>
            <span className="metric-value">{row[i] === null || row[i] === undefined ? "–" : formatNumber(v)}</span>
            {share && <span className="metric-note">{percent(v, b)} of {formatNumber(b)}</span>}
            {!share && isFinite(b) && <span className="metric-note">{formatNumber(b)} without filters</span>}
          </div>
        );
      })}
    </div>
  );
}

// Results table

function TableBody({ component, baseAttrs, refinements, linked = [], height, onRefine }: BodyProps) {
  const source = useSource();
  const columns = (component.config.columns as string[] | undefined) ?? [];
  const pageSize = Number(component.config.page_size ?? 25);
  const [sort, setSort] = useState<{ attribute: string; descending: boolean } | null>(null);
  const [offset, setOffset] = useState(0);
  const q = [...refinements, ...linked];
  const refKey = JSON.stringify(q);
  useEffect(() => setOffset(0), [refKey]);
  const key = JSON.stringify([component.dataset_id, columns, sort, offset, pageSize, q]);
  const { data, error, loading } = useQuery<RecordsResult>(key, () =>
    source.records(component, { columns, sort: sort?.attribute, descending: sort?.descending, limit: pageSize, offset }, q));
  const kinds = useMemo(() => new Map(baseAttrs.map((a) => [a.name, a.kind])), [baseAttrs]);
  const canPick = (name: string) => !!onRefine && ["string", "boolean", "number"].includes(kinds.get(name) ?? "");
  const selected = (name: string) => new Set(selectedValues(refinements, name).map(String));
  return (
    <div className={`records${loading && data ? " loading-fade" : ""}`}>
      <Status error={error} loading={loading} empty={!data} />
      {data && (
        <>
          <div className="result-table" style={{ maxHeight: height }}>
            <table>
              <thead>
                <tr>
                  {data.columns.map((c) => (
                    <th key={c}>
                      <button className="sort-head" onClick={() => {
                        setOffset(0);
                        setSort(sort?.attribute === c ? (sort.descending ? null : { attribute: c, descending: true }) : { attribute: c, descending: false });
                      }} disabled={["list", "record"].includes(kinds.get(c) ?? "")}>
                        {c}{sort?.attribute === c ? (sort.descending ? " ↓" : " ↑") : ""}
                      </button>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {data.rows.map((r, i) => (
                  <tr key={i}>
                    {r.map((v, j) => {
                      const name = data.columns[j];
                      const pick = canPick(name) && v !== null && typeof v !== "object";
                      const sel = pick && selected(name).has(String(v));
                      return (
                        <td key={j} className={[typeof v === "number" ? "num" : "", pick ? "pickable-cell" : "", sel ? "picked" : ""].join(" ").trim()}
                          onClick={pick ? () => onRefine!(toggleValue(refinements, name, v)) : undefined}
                          title={typeof v === "string" && v.length > 40 ? v : undefined}>
                          {typeof v === "object" && v !== null ? JSON.stringify(v) : formatValue(v)}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
            {!data.rows.length && <div className="chart-empty">No rows match</div>}
          </div>
          <div className="pager">
            <span className="muted small">
              {data.total ? `${(offset + 1).toLocaleString()}–${Math.min(offset + pageSize, data.total).toLocaleString()} of ${data.total.toLocaleString()} rows` : "0 rows"}
            </span>
            <button className="btn small" disabled={offset === 0} onClick={() => setOffset(Math.max(0, offset - pageSize))}>Previous</button>
            <button className="btn small" disabled={offset + pageSize >= data.total} onClick={() => setOffset(offset + pageSize)}>Next</button>
          </div>
        </>
      )}
    </div>
  );
}

// Pivot table

// Sequential ramp, one hue light to dark. Text turns white on the two darkest steps.
const PIVOT_RAMP = ["#eef0fc", "#d6dbf8", "#b4bcf1", "#8994e6", "#5f6bd9"];
const PIVOT_MAX_COLUMNS = 12;
const PIVOT_MAX_ROWS = 60;

function PivotBody({ component, refinements, linked = [], height, onRefine }: BodyProps) {
  const source = useSource();
  const rowsAttr = component.config.rows as string | undefined;
  const colsAttr = (component.config.columns as string | undefined) || undefined;
  const measure = (component.config.measure as Metric | undefined) ?? { agg: "count", attribute: null };
  const spec: ChartSpec | null = rowsAttr
    ? { type: "grouped", dimensions: [{ attribute: rowsAttr }, ...(colsAttr ? [{ attribute: colsAttr }] : [])], measures: [measure] }
    : null;
  const q = [...refinements, ...linked];
  const key = JSON.stringify([component.dataset_id, spec, q]);
  const { data, error, loading } = useQuery<ChartResult | null>(key, () => (spec ? source.chart(component, spec, q) : Promise.resolve(null)));
  const table = useMemo(() => {
    if (!data) return null;
    const k = (v: unknown) => (v === null || v === undefined ? "(missing)" : String(v));
    const m = colsAttr ? 2 : 1;
    const rowTotals = new Map<string, number>();
    const colTotals = new Map<string, number>();
    const cells = new Map<string, number>();
    const raw = new Map<string, unknown>();
    for (const r of data.rows) {
      const rk = k(r[0]);
      const ck = colsAttr ? k(r[1]) : "";
      const v = Number(r[m]) || 0;
      raw.set(`r:${rk}`, r[0]);
      if (colsAttr) raw.set(`c:${ck}`, r[1]);
      rowTotals.set(rk, (rowTotals.get(rk) ?? 0) + v);
      colTotals.set(ck, (colTotals.get(ck) ?? 0) + v);
      cells.set(`${rk}\u0000${ck}`, v);
    }
    const ordered = data.dimensions?.[0]?.kind !== "value";
    let rows = [...rowTotals.keys()];
    if (!ordered) rows.sort((a, b) => rowTotals.get(b)! - rowTotals.get(a)!);
    const moreRows = Math.max(0, rows.length - PIVOT_MAX_ROWS);
    rows = rows.slice(0, PIVOT_MAX_ROWS);
    let cols = [...colTotals.keys()];
    if (data.dimensions?.[1]?.kind === "value") cols.sort((a, b) => colTotals.get(b)! - colTotals.get(a)!);
    const moreCols = Math.max(0, cols.length - PIVOT_MAX_COLUMNS);
    cols = cols.slice(0, PIVOT_MAX_COLUMNS);
    const max = Math.max(1, ...[...cells.values()]);
    return { rows, cols, cells, raw, rowTotals, colTotals, max, moreRows, moreCols };
  }, [data, colsAttr]);
  if (!rowsAttr) return <div className="chart-empty">Choose the column to list down the side.</div>;
  const additive = ["count", "sum"].includes(measure.agg);
  const pickRow = (rk: string) => data && onRefine?.(applyPick(refinements, data.dimensions ?? [], [table!.raw.get(`r:${rk}`)]));
  const pickCol = (ck: string) => data && onRefine?.(applyPick(refinements, data.dimensions ?? [], [undefined, table!.raw.get(`c:${ck}`)]));
  const pickCell = (rk: string, ck: string) =>
    data && onRefine?.(applyPick(refinements, data.dimensions ?? [], [table!.raw.get(`r:${rk}`), colsAttr ? table!.raw.get(`c:${ck}`) : undefined]));
  return (
    <div className={loading && data ? "loading-fade" : ""}>
      <Status error={error} loading={loading} empty={!data} />
      {table && (
        <div className="result-table pivot" style={{ maxHeight: height }}>
          <table>
            <thead>
              <tr>
                <th>{rowsAttr}{colsAttr ? ` / ${colsAttr}` : ""}</th>
                {table.cols.map((c) => (
                  <th key={c} className="num"><button className="link-cell" disabled={!onRefine} onClick={() => pickCol(c)}>{colsAttr ? formatValue(c) : metricLabel(measure)}</button></th>
                ))}
                {colsAttr && additive && <th className="num">Total</th>}
              </tr>
            </thead>
            <tbody>
              {table.rows.map((r) => (
                <tr key={r}>
                  <th><button className="link-cell" disabled={!onRefine} onClick={() => pickRow(r)}>{formatValue(r)}</button></th>
                  {table.cols.map((c) => {
                    const v = table.cells.get(`${r}\u0000${c}`);
                    const step = v === undefined ? -1 : Math.min(PIVOT_RAMP.length - 1, Math.floor((v / table.max) * PIVOT_RAMP.length));
                    return (
                      <td key={c} className={onRefine ? "num pickable-cell" : "num"} onClick={() => v !== undefined && pickCell(r, c)}
                        style={step >= 0 ? { background: PIVOT_RAMP[step], color: step >= 3 ? "#fff" : undefined } : undefined}>
                        {v === undefined ? "" : formatNumber(v)}
                      </td>
                    );
                  })}
                  {colsAttr && additive && <td className="num total">{formatNumber(table.rowTotals.get(r) ?? 0)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
          {(table.moreRows > 0 || table.moreCols > 0) && (
            <p className="muted small">
              {table.moreRows > 0 && `${table.moreRows} more rows. `}{table.moreCols > 0 && `${table.moreCols} more columns. `}Filter the page to see them.
            </p>
          )}
        </div>
      )}
    </div>
  );
}

// Tag cloud

function TagCloudBody({ component, attrs, refinements, onRefine }: BodyProps) {
  const name = component.config.attribute as string | undefined;
  const limit = Number(component.config.limit ?? 40);
  const attr = attrs.find((a) => a.name === name);
  if (!attr) return <div className="chart-empty">Choose a text column for these words.</div>;
  const text = attr.kind === "text";
  const items = (text ? attr.terms : attr.values ?? attr.top_values)?.filter((t) => t.value !== null).slice(0, limit) ?? [];
  if (!items.length) return <div className="chart-empty">No values</div>;
  const counts = items.map((t) => t.count);
  const lo = Math.min(...counts), hi = Math.max(...counts);
  const sel = new Set(selectedValues(refinements, attr.name).map(String));
  // Alphabetical, so a word keeps its place when the refinements change.
  const sorted = [...items].sort((a, b) => String(a.value).localeCompare(String(b.value)));
  return (
    <div className="tag-cloud">
      {sorted.map((t) => {
        const w = hi === lo ? 0.5 : Math.sqrt((t.count - lo) / (hi - lo));
        const v = String(t.value);
        return (
          <button key={v} className={`tag-word${sel.has(v) ? " picked" : ""}`}
            style={{ fontSize: `${12 + w * 18}px`, fontWeight: w > 0.6 ? 600 : 400, opacity: 0.6 + w * 0.4 }}
            title={`${v}: ${t.count.toLocaleString()} rows`}
            disabled={!onRefine}
            onClick={() => onRefine?.(text ? toggleContains(refinements, attr.name, v) : toggleValue(refinements, attr.name, t.value))}>
            {formatValue(t.value)}
          </button>
        );
      })}
      {text && <p className="muted small tag-note">Most common words in {attr.name}.{onRefine && " Click a word to keep rows that contain it."}</p>}
    </div>
  );
}

// Map

function MapBody({ component, attrs, refinements, linked = [], width, height, onRefine }: BodyProps) {
  const source = useSource();
  const name = component.config.attribute as string | undefined;
  const measure = (component.config.measure as Metric | undefined) ?? { agg: "count", attribute: null };
  const attr = attrs.find((a) => a.name === name);
  const points = attr?.paired_with || attr?.kind === "geo";
  const spec: ChartSpec | null = name && !points ? { type: "grouped", dimensions: [{ attribute: name }], measures: [measure] } : null;
  const q = [...refinements, ...linked];
  const key = JSON.stringify([component.dataset_id, spec, q]);
  const { data, error, loading } = useQuery<ChartResult | null>(key, () => (spec ? source.chart(component, spec, q) : Promise.resolve(null)));
  if (!attr) return <div className="chart-empty">Choose a place or location column for this map.</div>;
  if (points) return <PointBaseMap points={attr.points ?? []} width={width} height={Math.min(height, Math.round(width * 0.55))} />;
  return (
    <div className={loading && data ? "loading-fade" : ""}>
      <Status error={error} loading={loading} empty={!data} />
      {data && (
        <MapChart rows={data.rows} measure={metricLabel(measure)} width={width} height={height}
          selected={selectedValues(refinements, attr.name)}
          onPick={onRefine && ((v) => onRefine(toggleValue(refinements, attr.name, v)))} />
      )}
    </div>
  );
}

export function ComponentBody(props: BodyProps) {
  switch (props.component.type) {
    case "chart": return <ChartBody {...props} />;
    case "summary": return <SummaryBody {...props} />;
    case "table": return <TableBody {...props} />;
    case "pivot": return <PivotBody {...props} />;
    case "tagcloud": return <TagCloudBody {...props} />;
    case "map": return <MapBody {...props} />;
    default: return <div className="chart-empty">Unknown item</div>;
  }
}
