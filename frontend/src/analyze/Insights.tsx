import { ReactNode, useMemo, useState } from "react";
import {
  AnomalyResult, api, Attribute, DriversResult, ForecastResult, OutliersResult, Refinement, SeriesPoint, SeriesSpec,
} from "../api";
import ColumnList from "../components/ColumnList";
import Icon from "../components/Icon";
import { MenuItem, usePopClose } from "../components/ui";
import { capital, GRAINS, Measure, measureText, ROWS } from "./charts";
import { MeasurePanel, Pill } from "./ChartSentence";
import { formatDate, formatNumber } from "./format";
import { SINGLE } from "./palette";

type Tool = "forecast" | "anomalies" | "outliers" | "drivers";
const TOOLS: { id: Tool; name: string; note: string; icon: string }[] = [
  { id: "forecast", name: "Forecast", note: "Where a measure goes next", icon: "trend" },
  { id: "anomalies", name: "Anomalies over time", note: "Periods that break the pattern", icon: "clock" },
  { id: "outliers", name: "Outliers by group", note: "Values far from the rest", icon: "target" },
  { id: "drivers", name: "Key drivers", note: "What explains a difference", icon: "bolt" },
];
const SENSITIVITY: [string, number][] = [["High", 2.5], ["Normal", 3.5], ["Low", 5]];
const OUTLIERS_SHOWN = 50;
const HORIZONS = [3, 6, 12, 24];
const INK = SINGLE;
const BAND = "#D4D8EE";
const ALERT = "#A8322A";
const GRID = "#E6E8E9";
const TEXT = "#4A4F57";

function spanDays(points: SeriesPoint[]) {
  if (points.length < 2) return 0;
  return (Date.parse(points[points.length - 1].t) - Date.parse(points[0].t)) / 86400_000;
}

interface Marked extends SeriesPoint { kind: "history" | "forecast" | "checked"; anomaly?: boolean; p?: number | null }

/** Line chart of a time series: history solid, forecast dashed with its interval as a band. */
function SeriesChart({ points, label, split }: { points: Marked[]; label: string; split?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 860, H = 300, L = 56, R = 16, T = 14, B = 30;
  const xs = points.map((p) => Date.parse(p.t));
  const ys = points.flatMap((p) => [p.v, p.lo, p.hi]).filter((v): v is number => v !== null && v !== undefined);
  if (!points.length || !ys.length) return null;
  const x0 = Math.min(...xs), x1 = Math.max(...xs);
  const lowest = Math.min(0, ...ys), highest = Math.max(...ys) || 1;
  const raw = (highest - lowest) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const tick = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((m) => m >= raw) ?? raw;
  const y0 = Math.floor(lowest / tick) * tick, y1 = Math.ceil(highest / tick) * tick;
  const x = (t: number) => L + ((t - x0) / (x1 - x0 || 1)) * (W - L - R);
  const y = (v: number) => T + (1 - (v - y0) / (y1 - y0 || 1)) * (H - T - B);
  const span = spanDays(points);
  const ticks = Array.from({ length: Math.round((y1 - y0) / tick) + 1 }, (_, i) => y0 + tick * i);
  const line = (ps: Marked[]) => ps.filter((p) => p.v !== null).map((p, i) => `${i ? "L" : "M"}${x(Date.parse(p.t))},${y(p.v as number)}`).join("");
  const banded = points.filter((p) => p.lo !== null && p.lo !== undefined && p.hi !== null && p.hi !== undefined);
  const band = banded.length
    ? `M${banded.map((p) => `${x(Date.parse(p.t))},${y(p.hi as number)}`).join("L")}L${[...banded].reverse().map((p) => `${x(Date.parse(p.t))},${y(p.lo as number)}`).join("L")}Z`
    : "";
  const history = points.filter((p) => p.kind !== "forecast");
  const forecast = points.filter((p) => p.kind === "forecast");
  // Join the forecast to the last actual point so the line is continuous.
  const joined = forecast.length && history.length ? [history[history.length - 1], ...forecast] : forecast;
  const step = (W - L - R) / Math.max(1, points.length - 1);
  const h = hover !== null ? points[hover] : null;
  const xLabels = [0, Math.floor((points.length - 1) / 2), points.length - 1].filter((v, i, a) => a.indexOf(v) === i);

  return (
    <div className="series-chart">
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label} onMouseLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={L} x2={W - R} y1={y(v)} y2={y(v)} stroke={GRID} />
            <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11.5" fill={TEXT}>{formatNumber(v)}</text>
          </g>
        ))}
        {xLabels.map((i) => (
          <text key={i} x={x(xs[i])} y={H - 8} fontSize="11.5" fill={TEXT}
            textAnchor={i === 0 ? "start" : i === points.length - 1 ? "end" : "middle"}>
            {formatDate(new Date(points[i].t), span)}
          </text>
        ))}
        {split && <line x1={x(Date.parse(split))} x2={x(Date.parse(split))} y1={T} y2={H - B} stroke={TEXT} strokeDasharray="2 3" />}
        {band && <path d={band} fill={BAND} opacity={0.6} />}
        <path d={line(history)} fill="none" stroke={INK} strokeWidth={2} />
        {joined.length > 1 && <path d={line(joined)} fill="none" stroke={INK} strokeWidth={2} strokeDasharray="5 4" />}
        {points.map((p, i) => p.anomaly && p.v !== null ? (
          <g key={p.t}>
            <circle cx={x(Date.parse(p.t))} cy={y(p.v)} r={6} fill={ALERT} stroke="#fff" strokeWidth={2} />
            <text x={x(Date.parse(p.t))} y={y(p.v) - 10} textAnchor="middle" fontSize="11.5" fill={ALERT}>Anomaly</text>
          </g>
        ) : (hover === i && p.v !== null ? <circle key={p.t} cx={x(Date.parse(p.t))} cy={y(p.v)} r={4} fill={INK} /> : null))}
        {h && <line x1={x(Date.parse(h.t))} x2={x(Date.parse(h.t))} y1={T} y2={H - B} stroke={TEXT} strokeOpacity={0.4} />}
        {points.map((p, i) => (
          <rect key={`hit${p.t}`} x={x(Date.parse(p.t)) - step / 2} y={T} width={Math.max(step, 4)} height={H - T - B}
            fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      <div className="series-tip" aria-live="polite">
        {h ? (
          <>
            <strong>{formatDate(new Date(h.t), 0)}</strong>{" "}
            {h.kind === "forecast" ? "Forecast" : "Actual"}: {h.v === null ? "?" : formatNumber(h.v)}
            {h.lo !== null && h.lo !== undefined && h.hi !== null && h.hi !== undefined &&
              ` (expected ${formatNumber(h.lo)} to ${formatNumber(h.hi)})`}
            {h.anomaly ? `, anomaly (${Math.round((h.p ?? 0) * 100)}% likely)` : ""}
          </>
        ) : <span className="muted">Point at the chart for values.</span>}
      </div>
      <div className="series-legend">
        <span><i className="key solid" /> Actual</span>
        {forecast.length > 0 && <span><i className="key dashed" /> Forecast</span>}
        {band && <span><i className="key band" /> {forecast.length ? "Prediction interval" : "Expected range"}</span>}
        {points.some((p) => p.anomaly) && <span><i className="key alert" /> Anomaly</span>}
      </div>
    </div>
  );
}

/** Groups as rows with a bar for each value, the typical range shaded, outliers in red. */
function OutlierTable({ result, measureLabel, groupLabel, counting }: {
  result: OutliersResult; measureLabel: string; groupLabel: string; counting: boolean;
}) {
  const shown = result.groups.slice(0, OUTLIERS_SHOWN);
  const values = result.groups.map((g) => g.value);
  const lo = Math.min(0, ...values), hi = Math.max(...values, result.high);
  // Keep marks 3% inside the cell so the ends are not cut off.
  const at = (v: number) => `${3 + (94 * (Math.min(Math.max(v, lo), hi) - lo)) / (hi - lo || 1)}%`;
  const bandLeft = at(Math.max(result.low, lo));
  const bandWidth = `${parseFloat(at(Math.min(result.high, hi))) - parseFloat(bandLeft)}%`;
  return (
    <div className="table-scroll">
      <table className="list outliers-table" aria-label={`${measureLabel} by ${groupLabel}`}>
        <thead>
          <tr><th>{groupLabel}</th><th className="num">{measureLabel}</th><th className="outlier-bar-head">Compared with the typical range</th>
            {!counting && <th className="num">Rows</th>}<th className="num" title="How many typical spreads the value is from the median">Score</th></tr>
        </thead>
        <tbody>
          {shown.map((g) => (
            <tr key={g.group} className={g.outlier ? "outlier" : ""}>
              <td>{g.group}{g.outlier && <span className="outlier-flag">{(g.score ?? 0) > 0 ? "High" : "Low"}</span>}</td>
              <td className="num">{formatNumber(g.value)}</td>
              <td className="outlier-bar">
                <span className="outlier-band" style={{ left: bandLeft, width: bandWidth }} />
                <span className="outlier-mark" style={{ left: at(g.value) }} />
              </td>
              {!counting && <td className="num">{g.records.toLocaleString()}</td>}
              <td className="num">{g.score === null ? "" : g.score.toFixed(1)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function pct(n: number | null) {
  return n === null ? "" : `${n > 0 ? "+" : ""}${Math.round(n * 100)}%`;
}

const options = (n: number, unit: string) => `${n} ${unit}${n === 1 ? "" : "s"}`;

function Choices<T extends string | number>({ items, value, onChange }: { items: { id: T; label: ReactNode; disabled?: boolean }[]; value: T; onChange: (id: T) => void }) {
  return <>{items.map((i) => (
    <MenuItem key={i.id} disabled={i.disabled} onClick={() => onChange(i.id)} end={i.id === value ? <Icon name="check" size={15} /> : undefined}>{i.label}</MenuItem>
  ))}</>;
}

function ColumnChoice({ columns, value, onChange }: { columns: Attribute[]; value: string; onChange: (name: string) => void }) {
  const close = usePopClose();
  return <ColumnList columns={columns} chosen={value} onChoose={(a) => { onChange(a.name); close(); }} />;
}

function HorizonForm({ value, onChange }: { value: number; onChange: (n: number) => void }) {
  return (
    <label className="field pop-form">Another number
      <input type="number" min={1} max={365} value={value} onChange={(e) => onChange(Math.min(365, Math.max(1, Number(e.target.value) || 1)))} />
    </label>
  );
}

/** Forecasts, anomalies, outliers and key drivers, each asked for in a sentence. */
export default function Insights({ datasetId, attributes, refinements, bigquery }: {
  datasetId: string;
  /** Columns over all rows. */
  attributes: Attribute[];
  refinements: Refinement[];
  bigquery: boolean;
}) {
  const dates = attributes.filter((a) => a.kind === "date" && a.bq_type !== "TIME");
  const numbers = attributes.filter((a) => a.kind === "number");
  const groups = attributes.filter((a) => (a.kind === "string" || a.kind === "boolean") && (a.distinct ?? 0) > 1 && (a.distinct ?? 0) <= 500);
  // Columns to find outliers among: ones with more than a few values.
  const groupables = attributes.filter((a) => ["string", "boolean", "date", "number"].includes(a.kind) && !a.bq_type.endsWith("[]") && (a.distinct ?? 0) >= 5);
  const [tool, setTool] = useState<Tool>(!bigquery ? "outliers" : dates.length ? "forecast" : "drivers");
  const [groupAttr, setGroupAttr] = useState(groupables.find((a) => a.kind === "string" && (a.distinct ?? 0) < (a.rows - a.nulls) / 2)?.name ?? groupables[0]?.name ?? "");
  const [threshold, setThreshold] = useState(3.5);
  const [minRecords, setMinRecords] = useState(1);
  const [dateAttr, setDateAttr] = useState(dates[0]?.name ?? "");
  const [grain, setGrain] = useState("month");
  const [measure, setMeasure] = useState<Measure>(ROWS);
  const [horizon, setHorizon] = useState(6);
  const used = new Set(refinements.map((r) => r.attribute));
  const [dims, setDims] = useState<string[]>(groups.filter((g) => !used.has(g.name)).slice(0, 3).map((g) => g.name));
  const [compare, setCompare] = useState<"refined" | "period">(refinements.length || !dates.length ? "refined" : "period");
  const [split, setSplit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fc, setFc] = useState<ForecastResult | null>(null);
  const [an, setAn] = useState<AnomalyResult | null>(null);
  const [ol, setOl] = useState<OutliersResult | null>(null);
  const [dr, setDr] = useState<DriversResult | null>(null);
  // What each result was asked with, so its headings stay right while the sentence is edited.
  const [asked, setAsked] = useState<Partial<Record<Tool, { measure: Measure; group: string; grain: string; compare: string }>>>({});

  const series = tool === "forecast" || tool === "anomalies";
  const now = asked[tool] ?? { measure, group: groupAttr, grain, compare };
  const label = capital(measureText(now.measure));
  const counting = !now.measure.attribute;
  const missing = series && !dateAttr ? "This needs a date column."
    : tool === "outliers" && !groupAttr ? "This needs a column with at least 5 different values."
    : tool === "drivers" && !dims.length ? "Choose at least one column to break the difference down by."
    : tool === "drivers" && compare === "refined" && !refinements.length ? "Add a filter first. Key drivers then explains how the filtered rows differ from the rest."
    : tool === "drivers" && compare === "period" && !split ? "Choose the date to compare before and after." : "";

  async function run() {
    setBusy(true);
    setError("");
    const fn = measure.agg;
    const attribute = measure.attribute ?? "";
    try {
      const spec: SeriesSpec = { date_attribute: dateAttr, grain, fn, attribute, horizon };
      if (tool === "forecast") setFc(await api.forecast(datasetId, spec, refinements));
      else if (tool === "anomalies") setAn(await api.anomalies(datasetId, spec, refinements));
      else if (tool === "outliers") setOl(await api.outliers(datasetId, { group_attribute: groupAttr, fn, attribute, threshold, min_records: minRecords }, refinements));
      else setDr(await api.drivers(datasetId, { fn, attribute, dimensions: dims, compare, date_attribute: dateAttr, split }, refinements));
      setAsked({ ...asked, [tool]: { measure, group: groupAttr, grain, compare } });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  }

  const fcPoints = useMemo<Marked[]>(() => fc ? [
    ...fc.history.map((p) => ({ ...p, kind: "history" as const })),
    ...fc.forecast.map((p) => ({ ...p, kind: "forecast" as const })),
  ] : [], [fc]);
  const anPoints = useMemo<Marked[]>(() => an ? [
    ...an.history.map((p) => ({ ...p, kind: "history" as const })),
    ...an.checked.map((p) => ({ ...p, kind: "checked" as const })),
  ] : [], [an]);

  // Key drivers and forecasts take the functions BigQuery accepts for them.
  const allowed: Record<Tool, string[]> = { forecast: ["sum", "avg"], anomalies: ["sum", "avg"], outliers: ["sum", "avg", "min", "max"], drivers: ["sum"] };
  const measurePill = (
    <Pill label="Measure" panel={<MeasurePanel value={measure} attrs={numbers} aggs={allowed[tool]} onChange={setMeasure} />}>{measureText(measure)}</Pill>
  );
  const datePill = dates.length > 1 && (
    <>using<Pill label="Date column" panel={<ColumnChoice columns={dates} value={dateAttr} onChange={setDateAttr} />}>{dateAttr}</Pill></>
  );
  const unit = options(horizon, grain);
  const result = { forecast: fc, anomalies: an, outliers: ol, drivers: dr }[tool];
  const found = an?.checked.filter((p) => p.anomaly).length ?? 0;
  const total = (ps: SeriesPoint[]) => ps.reduce((t, p) => t + (p.v ?? 0), 0);

  function chooseTool(t: Tool) {
    setTool(t);
    setError("");
    if (measure.attribute && !allowed[t].includes(measure.agg)) setMeasure({ agg: "sum", attribute: measure.attribute });
  }

  return (
    <div className="insights">
      <nav className="insight-tools" aria-label="Insights">
        <div role="tablist" aria-orientation="vertical" aria-label="Kind of insight">
          {TOOLS.map((t) => {
            const off = t.id !== "outliers" && !bigquery ? "Needs BigQuery" : (t.id === "forecast" || t.id === "anomalies") && !dates.length ? "Needs a date column" : "";
            return (
              <button key={t.id} type="button" role="tab" aria-selected={tool === t.id} disabled={!!off} className={tool === t.id ? "active" : ""} onClick={() => chooseTool(t.id)}>
                <Icon name={t.icon} size={18} />
                <span><strong>{t.name}</strong><span className="muted small">{off || t.note}</span></span>
              </button>
            );
          })}
        </div>
        <p className="muted small">
          {bigquery ? "These run in BigQuery on the sample, with your filters. You do not need to train a model." : "Forecasts, anomalies and key drivers use BigQuery functions, so they are off in local mode."}
        </p>
      </nav>
      <div className="insight-main">
        <div className="panel sentence-bar">
          <div className="sentence" role="group" aria-label="What to look for">
            {tool === "forecast" && <span className="phrase">Forecast{measurePill}by
              <Pill label="Period" panel={<Choices items={GRAINS.map((g) => ({ id: g, label: capital(g) }))} value={grain} onChange={setGrain} />}>{grain}</Pill>{datePill} for the next
              <Pill label="Periods ahead" panel={<><Choices items={HORIZONS.map((n) => ({ id: n, label: options(n, grain) }))} value={horizon} onChange={setHorizon} /><HorizonForm value={horizon} onChange={setHorizon} /></>}>{unit}</Pill></span>}
            {tool === "anomalies" && <span className="phrase">Find unusual values of{measurePill}by
              <Pill label="Period" panel={<Choices items={GRAINS.map((g) => ({ id: g, label: capital(g) }))} value={grain} onChange={setGrain} />}>{grain}</Pill>{datePill}</span>}
            {tool === "outliers" && <span className="phrase">Find
              <Pill label="Group by" panel={<ColumnChoice columns={groupables} value={groupAttr} onChange={setGroupAttr} />}>{groupAttr || "choose a column"}</Pill>
              values with an unusual{measurePill}with
              <Pill label="Sensitivity" panel={<Choices items={SENSITIVITY.map(([n, v]) => ({ id: v, label: n }))} value={threshold} onChange={setThreshold} />}>{SENSITIVITY.find(([, v]) => v === threshold)?.[0].toLowerCase()}</Pill>sensitivity
              {measure.attribute && <label className="phrase">in groups of at least
                <input type="number" min={1} value={minRecords} aria-label="Fewest rows in a group" onChange={(e) => setMinRecords(Math.max(1, Number(e.target.value) || 1))} />rows</label>}</span>}
            {tool === "drivers" && <span className="phrase">Explain the difference in{measurePill}between
              <Pill label="Compare" panel={<Choices value={compare} onChange={setCompare} items={[
                { id: "refined" as const, label: "Filtered rows and the rest" }, { id: "period" as const, label: "Before and after a date", disabled: !dates.length }]} />}>
                {compare === "refined" ? "filtered rows and the rest" : "before and after"}</Pill>
              {compare === "period" && <><input type="date" value={split} aria-label="Split date" onChange={(e) => setSplit(e.target.value)} />{datePill}</>}
              broken down by
              <Pill label="Break down by" empty={!dims.length} panel={
                <fieldset className="tick-list"><legend className="menu-title">Up to 6 columns</legend>
                  {groups.map((g) => (
                    <label key={g.name} className="value-row"><input type="checkbox" checked={dims.includes(g.name)} disabled={!dims.includes(g.name) && dims.length >= 6}
                      onChange={(e) => setDims(e.target.checked ? [...dims, g.name] : dims.filter((d) => d !== g.name))} />{g.name}</label>
                  ))}</fieldset>}>{dims.length ? (dims.length > 3 ? `${dims.length} columns` : dims.join(", ")) : "choose columns"}</Pill></span>}
          </div>
          <button type="button" className="btn primary" onClick={run} disabled={busy || !!missing}>{busy ? "Running…" : result ? "Run again" : "Run"}</button>
        </div>
        {missing && <p className="muted insight-note">{missing}</p>}
        {error && <p className="error insight-note">{error}</p>}

        {result && !missing && (
          <section className={`panel insight-result${busy ? " loading-fade" : ""}`} aria-label="Result">
            {tool === "forecast" && fc && (
              <>
                <div className="stat-row">
                  {counting || now.measure.agg === "sum"
                    ? <div><strong>{formatNumber(total(fc.forecast))}</strong><span className="muted small">{label.toLowerCase()} expected in the forecast</span></div>
                    : <div><strong>{formatNumber(total(fc.forecast) / Math.max(1, fc.forecast.length))}</strong><span className="muted small">{label.toLowerCase()} expected, on average</span></div>}
                  <div><strong>{Math.round(fc.confidence * 100)}%</strong><span className="muted small">chance of falling in the shaded band</span></div>
                </div>
                <SeriesChart points={fcPoints} label={`${label} by ${now.grain}, with a forecast`} />
                <div className="table-scroll">
                  <table className="list" aria-label="Forecast values">
                    <thead><tr><th>{capital(now.grain)}</th><th className="num">Forecast</th><th className="num">Likely range</th></tr></thead>
                    <tbody>{fc.forecast.map((p) => (
                      <tr key={p.t}><td>{formatDate(new Date(p.t), now.grain === "day" || now.grain === "week" ? 1 : now.grain === "year" ? 4 * 365 : 100)}</td><td className="num">{formatNumber(p.v ?? 0)}</td>
                        <td className="num">{formatNumber(p.lo ?? 0)} to {formatNumber(p.hi ?? 0)}</td></tr>))}</tbody>
                  </table>
                </div>
                <p className="muted small">Made with BigQuery's AI.FORECAST function.</p>
              </>
            )}
            {tool === "anomalies" && an && (
              <>
                <h2>{found ? `${found} of the last ${an.checked.length} ${now.grain}s ${found === 1 ? "is" : "are"} unusual` : `Nothing unusual in the last ${an.checked.length} ${now.grain}s`}</h2>
                <SeriesChart points={anPoints} label={`${label} by ${now.grain}, with anomalies`} split={an.split} />
                <p className="muted small">BigQuery's AI.DETECT_ANOMALIES function checks the periods after the dotted line against the ones before it.</p>
              </>
            )}
            {tool === "outliers" && ol && (
              <>
                <h2>{ol.outliers ? `${ol.outliers} of ${ol.total.toLocaleString()} ${now.group} values ${ol.outliers === 1 ? "is an outlier" : "are outliers"}` : `No outliers among ${ol.total.toLocaleString()} ${now.group} values`}</h2>
                <p>The typical range is {formatNumber(ol.low)} to {formatNumber(ol.high)}, and the median is {formatNumber(ol.median)}.</p>
                <OutlierTable result={ol} measureLabel={label} groupLabel={now.group} counting={counting} />
                <p className="muted small">
                  Each value is compared with the median of them all. The score is its distance from the median in typical spreads (a robust z-score).
                  Outliers score {ol.threshold} or more, either way.{ol.total > OUTLIERS_SHOWN ? ` These are the ${OUTLIERS_SHOWN} furthest from the median.` : ""}
                </p>
              </>
            )}
            {tool === "drivers" && dr && (
              <>
                {dr.overall && (
                  <div className="stat-row">
                    <div><strong>{formatNumber(dr.overall.metric_interest ?? 0)}</strong><span className="muted small">{label.toLowerCase()} in the {now.compare === "refined" ? "filtered rows" : "later period"}</span></div>
                    <div><strong>{formatNumber(dr.overall.metric_reference ?? 0)}</strong><span className="muted small">{label.toLowerCase()} in the {now.compare === "refined" ? "rest" : "earlier period"}</span></div>
                  </div>
                )}
                <div className="table-scroll">
                  <table className="list drivers-table" aria-label="Key drivers">
                    <thead><tr><th>Segment</th><th className="num">{now.compare === "refined" ? "Filtered" : "After"}</th><th className="num">{now.compare === "refined" ? "Rest" : "Before"}</th>
                      <th className="num">Difference</th><th className="num" title="The part of the difference that the larger segments around this one do not explain">Unexpected</th></tr></thead>
                    <tbody>{dr.drivers.map((d) => (
                      <tr key={d.segment.join("|")}><td>{d.segment.join(", ")}</td><td className="num">{formatNumber(d.metric_interest ?? 0)}</td><td className="num">{formatNumber(d.metric_reference ?? 0)}</td>
                        <td className="num">{formatNumber(d.difference ?? 0)} <span className="muted">{pct(d.relative_difference)}</span></td><td className="num">{formatNumber(d.unexpected_difference ?? 0)}</td></tr>))}</tbody>
                  </table>
                </div>
                <p className="muted small">Made with BigQuery's AI.KEY_DRIVERS function, with the most unexpected differences first.</p>
              </>
            )}
          </section>
        )}
      </div>
    </div>
  );
}
