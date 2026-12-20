import { useMemo, useState } from "react";
import {
  AnomalyResult, api, Attribute, DriversResult, ForecastResult, OutliersResult, Refinement, SeriesPoint, SeriesSpec,
} from "../api";
import { formatDate, formatNumber } from "./format";

type Tool = "forecast" | "anomalies" | "outliers" | "drivers";
const TOOL_NAMES: Record<Tool, string> = {
  forecast: "Forecast", anomalies: "Anomalies over time", outliers: "Outliers by group", drivers: "Key drivers",
};
const SENSITIVITY: [string, number][] = [["High", 2.5], ["Normal", 3.5], ["Low", 5]];
const OUTLIERS_SHOWN = 50;
const GRAINS = ["day", "week", "month", "quarter", "year"];
const INK = "#4F60FF";
const BAND = "#BFC6FF";
const ALERT = "#c2413a";
const GRID = "#E1E1E9";
const TEXT = "#4F5564";

function spanDays(points: SeriesPoint[]) {
  if (points.length < 2) return 0;
  return (Date.parse(points[points.length - 1].t) - Date.parse(points[0].t)) / 86400_000;
}

interface Marked extends SeriesPoint { kind: "history" | "forecast" | "checked"; anomaly?: boolean; p?: number | null }

/** Line chart of a time series: history solid, forecast dashed with its interval as a band. */
function SeriesChart({ points, label, split }: { points: Marked[]; label: string; split?: string }) {
  const [hover, setHover] = useState<number | null>(null);
  const W = 760, H = 260, L = 56, R = 16, T = 14, B = 30;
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
            <text x={L - 6} y={y(v) + 4} textAnchor="end" fontSize="11" fill={TEXT}>{formatNumber(v)}</text>
          </g>
        ))}
        {xLabels.map((i) => (
          <text key={i} x={x(xs[i])} y={H - 8} fontSize="11" fill={TEXT}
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
            <text x={x(Date.parse(p.t))} y={y(p.v) - 10} textAnchor="middle" fontSize="11" fill={ALERT}>Anomaly</text>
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
    <div className="table-scroll short">
      <table className="grid compact outliers-table" aria-label={`${measureLabel} by ${groupLabel}`}>
        <thead>
          <tr><th>{groupLabel}</th><th>{measureLabel}</th><th className="outlier-bar-head">Compared with the typical range</th>
            {!counting && <th>Records</th>}<th title="How many typical spreads the value is from the median">Score</th></tr>
        </thead>
        <tbody>
          {shown.map((g) => (
            <tr key={g.group} className={g.outlier ? "outlier" : ""}>
              <td>{g.group}{g.outlier && <span className="outlier-flag">{(g.score ?? 0) > 0 ? "High" : "Low"}</span>}</td>
              <td>{formatNumber(g.value)}</td>
              <td className="outlier-bar">
                <span className="outlier-band" style={{ left: bandLeft, width: bandWidth }} />
                <span className="outlier-mark" style={{ left: at(g.value) }} />
              </td>
              {!counting && <td>{g.records.toLocaleString()}</td>}
              <td>{g.score === null ? "" : g.score.toFixed(1)}</td>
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

export default function AnalyzePanel({ datasetId, attributes, refinements, bigquery, onClose }: {
  datasetId: string;
  attributes: Attribute[];
  refinements: Refinement[];
  bigquery: boolean;
  onClose: () => void;
}) {
  const dates = attributes.filter((a) => a.kind === "date" && a.bq_type !== "TIME");
  const numbers = attributes.filter((a) => a.kind === "number");
  const groups = attributes.filter((a) => (a.kind === "string" || a.kind === "boolean") && (a.distinct ?? 0) > 1 && (a.distinct ?? 0) <= 500);
  // Attributes to find outliers among: text, true/false and dates with more than a few values.
  const groupables = attributes.filter((a) => ["string", "boolean", "date", "number"].includes(a.kind) && !a.bq_type.endsWith("[]") && (a.distinct ?? 0) >= 5);
  const [tool, setTool] = useState<Tool>(!bigquery ? "outliers" : dates.length ? "forecast" : "drivers");
  const [groupAttr, setGroupAttr] = useState(groupables.find((a) => a.kind === "string")?.name ?? groupables[0]?.name ?? "");
  const [threshold, setThreshold] = useState(3.5);
  const [minRecords, setMinRecords] = useState(1);
  const [ol, setOl] = useState<OutliersResult | null>(null);
  const [dateAttr, setDateAttr] = useState(dates[0]?.name ?? "");
  const [grain, setGrain] = useState("month");
  const [measure, setMeasure] = useState("count:");
  const [horizon, setHorizon] = useState(6);
  const refined = new Set(refinements.map((r) => r.attribute));
  const [dims, setDims] = useState<string[]>(groups.filter((g) => !refined.has(g.name)).slice(0, 3).map((g) => g.name));
  const [compare, setCompare] = useState<"refined" | "period">(refinements.length ? "refined" : "period");
  const [split, setSplit] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [fc, setFc] = useState<ForecastResult | null>(null);
  const [an, setAn] = useState<AnomalyResult | null>(null);
  const [dr, setDr] = useState<DriversResult | null>(null);

  const [fn, attr] = measure.split(":");
  const measureLabel = fn === "count" ? "Records" : `${{ sum: "Sum", avg: "Average", min: "Minimum", max: "Maximum" }[fn]} of ${attr}`;

  async function run() {
    setBusy(true);
    setError("");
    try {
      const spec: SeriesSpec = { date_attribute: dateAttr, grain, fn, attribute: attr, horizon };
      if (tool === "forecast") setFc(await api.forecast(datasetId, spec, refinements));
      else if (tool === "anomalies") setAn(await api.anomalies(datasetId, spec, refinements));
      else if (tool === "outliers") setOl(await api.outliers(datasetId, { group_attribute: groupAttr, fn, attribute: attr, threshold, min_records: minRecords }, refinements));
      else setDr(await api.drivers(datasetId, { fn, attribute: attr, dimensions: dims, compare, date_attribute: dateAttr, split }, refinements));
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

  const measures = (allowAll: boolean, extremes = false) => (
    <label>Measure
      <select value={measure} onChange={(e) => setMeasure(e.target.value)} aria-label="Measure">
        <option value="count:">Number of records</option>
        {numbers.map((n) => <option key={`sum${n.name}`} value={`sum:${n.name}`}>Sum of {n.name}</option>)}
        {allowAll && numbers.map((n) => <option key={`avg${n.name}`} value={`avg:${n.name}`}>Average of {n.name}</option>)}
        {extremes && numbers.map((n) => <option key={`min${n.name}`} value={`min:${n.name}`}>Minimum of {n.name}</option>)}
        {extremes && numbers.map((n) => <option key={`max${n.name}`} value={`max:${n.name}`}>Maximum of {n.name}</option>)}
      </select>
    </label>
  );

  return (
    <section className="analyze-panel" aria-label="Analyze">
      <div className="analyze-head">
        <h2>Analyze</h2>
        <div className="tabs small" role="tablist">
          {(["forecast", "anomalies", "outliers", "drivers"] as Tool[]).map((t) => {
            const needsBigQuery = t !== "outliers" && !bigquery;
            return (
              <button key={t} role="tab" aria-selected={tool === t} className={tool === t ? "active" : ""}
                disabled={needsBigQuery || ((t === "forecast" || t === "anomalies") && !dates.length)}
                title={needsBigQuery ? "Needs BigQuery" : undefined} onClick={() => { setTool(t); setError(""); }}>
                {TOOL_NAMES[t]}
              </button>
            );
          })}
        </div>
        <span className="muted small">
          {tool === "outliers" ? "Compares groups on the sample" : "Runs BigQuery AI functions on the sample"}
          {refinements.length ? ", with the refinements" : ""}.
        </span>
        <button className="link small" onClick={onClose}>Close</button>
      </div>

      <div className="analyze-controls">
        {tool === "outliers" && <>
          <label>Group by
            <select value={groupAttr} onChange={(e) => setGroupAttr(e.target.value)} aria-label="Group by">
              {groupables.map((g) => <option key={g.name}>{g.name}</option>)}
            </select>
          </label>
          {measures(true, true)}
          <label>Sensitivity
            <select value={threshold} onChange={(e) => setThreshold(Number(e.target.value))} aria-label="Sensitivity">
              {SENSITIVITY.map(([name, v]) => <option key={v} value={v}>{name}</option>)}
            </select>
          </label>
          <label title="Leave out groups with fewer records, whose averages are less reliable">Min. records
            <input type="number" min={1} value={minRecords} onChange={(e) => setMinRecords(Math.max(1, Number(e.target.value) || 1))}
              aria-label="Minimum records per group" style={{ width: 70 }} />
          </label>
        </>}
        {(tool === "forecast" || tool === "anomalies") && <>
          <label>Date
            <select value={dateAttr} onChange={(e) => setDateAttr(e.target.value)} aria-label="Date attribute">
              {dates.map((d) => <option key={d.name}>{d.name}</option>)}
            </select>
          </label>
          <label>By
            <select value={grain} onChange={(e) => setGrain(e.target.value)} aria-label="Grain">
              {GRAINS.map((g) => <option key={g}>{g}</option>)}
            </select>
          </label>
          {measures(true)}
          {tool === "forecast" && (
            <label>Periods ahead
              <input type="number" min={1} max={365} value={horizon} onChange={(e) => setHorizon(Number(e.target.value) || 1)}
                aria-label="Periods ahead" style={{ width: 70 }} />
            </label>
          )}
        </>}
        {tool === "drivers" && <>
          {measures(false)}
          <label>Compare
            <select value={compare} onChange={(e) => setCompare(e.target.value as "refined" | "period")} aria-label="Compare">
              <option value="refined">Refined records with the rest</option>
              <option value="period" disabled={!dates.length}>After a date with before it</option>
            </select>
          </label>
          {compare === "period" && <>
            <select value={dateAttr} onChange={(e) => setDateAttr(e.target.value)} aria-label="Date attribute">
              {dates.map((d) => <option key={d.name}>{d.name}</option>)}
            </select>
            <input type="date" value={split} onChange={(e) => setSplit(e.target.value)} aria-label="Split date" />
          </>}
          <fieldset className="analyze-dims">
            <legend>Break down by (up to 6)</legend>
            {groups.map((g) => (
              <label key={g.name} className="check">
                <input type="checkbox" checked={dims.includes(g.name)}
                  disabled={!dims.includes(g.name) && dims.length >= 6}
                  onChange={(e) => setDims(e.target.checked ? [...dims, g.name] : dims.filter((d) => d !== g.name))} />
                {g.name}
              </label>
            ))}
          </fieldset>
        </>}
        <button className="btn primary small" onClick={run}
          disabled={busy || ((tool === "forecast" || tool === "anomalies") && !dateAttr) || (tool === "outliers" && !groupAttr)
            || (tool === "drivers" && (!dims.length || (compare === "period" && !split)))}>
          {busy ? "Running…" : "Run"}
        </button>
      </div>
      {tool === "drivers" && compare === "refined" && !refinements.length && (
        <p className="muted small">Refine the data first, for example click a value in a tile. Key drivers then explains how the refined records differ from the rest.</p>
      )}
      {error && <p className="error small">{error}</p>}

      {tool === "forecast" && fc && (
        <>
          <SeriesChart points={fcPoints} label={`${measureLabel} by ${grain}, with a forecast`} />
          <p className="muted small">AI.FORECAST (TimesFM). The band is the {Math.round(fc.confidence * 100)}% prediction interval.</p>
        </>
      )}
      {tool === "anomalies" && an && (
        <>
          <SeriesChart points={anPoints} label={`${measureLabel} by ${grain}, with anomalies`} split={an.split} />
          <p className="small">
            {an.checked.filter((p) => p.anomaly).length
              ? `${an.checked.filter((p) => p.anomaly).length} of the last ${an.checked.length} periods are anomalies.`
              : `No anomalies in the last ${an.checked.length} periods.`}{" "}
            <span className="muted">AI.DETECT_ANOMALIES checks the periods after the dotted line against the ones before it.</span>
          </p>
        </>
      )}
      {tool === "outliers" && ol && (
        <>
          <p className="small">
            {ol.outliers
              ? `${ol.outliers} of ${ol.total.toLocaleString()} ${groupAttr} values are outliers.`
              : `No outliers among ${ol.total.toLocaleString()} ${groupAttr} values.`}{" "}
            Typical range {formatNumber(ol.low)} to {formatNumber(ol.high)}, median {formatNumber(ol.median)}.
          </p>
          <OutlierTable result={ol} measureLabel={measureLabel} groupLabel={groupAttr} counting={fn === "count"} />
          <p className="muted small">
            The {fn === "count" ? "number of records" : measureLabel.toLowerCase()} for each {groupAttr} value is compared with the median of all of them. The score is the
            distance from the median in typical spreads (robust z-score, from the median absolute deviation). Outliers have a score of
            {" "}{ol.threshold} or more either way.{ol.total > OUTLIERS_SHOWN ? ` Showing the ${OUTLIERS_SHOWN} furthest from the median.` : ""}
          </p>
        </>
      )}
      {tool === "drivers" && dr && (
        <>
          {dr.overall && (
            <p className="small">
              {measureLabel}: {formatNumber(dr.overall.metric_interest ?? 0)} in the {compare === "refined" ? "refined records" : "later period"},
              {" "}{formatNumber(dr.overall.metric_reference ?? 0)} in the {compare === "refined" ? "rest" : "earlier period"}.
            </p>
          )}
          <div className="table-scroll short">
            <table className="grid compact drivers-table">
              <thead>
                <tr><th>Segment</th><th>{compare === "refined" ? "Refined" : "After"}</th><th>{compare === "refined" ? "Rest" : "Before"}</th>
                  <th>Difference</th><th title="The part of the difference not explained by the segment's parents">Unexpected</th></tr>
              </thead>
              <tbody>
                {dr.drivers.map((d) => (
                  <tr key={d.segment.join("|")}>
                    <td>{d.segment.join(", ")}</td>
                    <td>{formatNumber(d.metric_interest ?? 0)}</td>
                    <td>{formatNumber(d.metric_reference ?? 0)}</td>
                    <td>{formatNumber(d.difference ?? 0)} <span className="muted">{pct(d.relative_difference)}</span></td>
                    <td>{formatNumber(d.unexpected_difference ?? 0)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="muted small">AI.KEY_DRIVERS. Segments are sorted by the unexpected part of their difference.</p>
        </>
      )}
    </section>
  );
}
