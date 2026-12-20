import { useMemo, useState } from "react";
import {
  AnomalyResult, api, Attribute, DriversResult, ForecastResult, Refinement, SeriesPoint, SeriesSpec,
} from "../api";
import { formatDate, formatNumber } from "./format";

type Tool = "forecast" | "anomalies" | "drivers";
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

function pct(n: number | null) {
  return n === null ? "" : `${n > 0 ? "+" : ""}${Math.round(n * 100)}%`;
}

export default function AnalyzePanel({ datasetId, attributes, refinements, onClose }: {
  datasetId: string;
  attributes: Attribute[];
  refinements: Refinement[];
  onClose: () => void;
}) {
  const dates = attributes.filter((a) => a.kind === "date" && a.bq_type !== "TIME");
  const numbers = attributes.filter((a) => a.kind === "number");
  const groups = attributes.filter((a) => (a.kind === "string" || a.kind === "boolean") && (a.distinct ?? 0) > 1 && (a.distinct ?? 0) <= 500);
  const [tool, setTool] = useState<Tool>(dates.length ? "forecast" : "drivers");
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

  const measures = (allowAll: boolean) => (
    <label>Measure
      <select value={measure} onChange={(e) => setMeasure(e.target.value)} aria-label="Measure">
        <option value="count:">Number of records</option>
        {numbers.map((n) => <option key={`sum${n.name}`} value={`sum:${n.name}`}>Sum of {n.name}</option>)}
        {allowAll && numbers.map((n) => <option key={`avg${n.name}`} value={`avg:${n.name}`}>Average of {n.name}</option>)}
      </select>
    </label>
  );

  return (
    <section className="analyze-panel" aria-label="Analyze">
      <div className="analyze-head">
        <h2>Analyze</h2>
        <div className="tabs small" role="tablist">
          {(["forecast", "anomalies", "drivers"] as Tool[]).map((t) => (
            <button key={t} role="tab" aria-selected={tool === t} className={tool === t ? "active" : ""}
              disabled={t !== "drivers" && !dates.length} onClick={() => { setTool(t); setError(""); }}>
              {{ forecast: "Forecast", anomalies: "Anomalies", drivers: "Key drivers" }[t]}
            </button>
          ))}
        </div>
        <span className="muted small">Runs BigQuery AI functions on the sample{refinements.length ? ", with the refinements" : ""}.</span>
        <button className="link small" onClick={onClose}>Close</button>
      </div>

      <div className="analyze-controls">
        {tool !== "drivers" && <>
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
          disabled={busy || (tool !== "drivers" && !dateAttr) || (tool === "drivers" && (!dims.length || (compare === "period" && !split)))}>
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
