import { ReactNode } from "react";
import { ChartResult } from "../api";
import { ChartType } from "./chartPick";
import { formatDate, formatNumber, formatValue } from "./format";
import { useTooltip } from "./MiniCharts";
import { MapChart } from "./maps";
import { BoxChart, PieChart, TimelineChart } from "./MoreCharts";

// Categorical palette, fixed order (validated set). One series uses the brand primary.
export const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];
const SINGLE = "#4F60FF";
const OTHER = "#9aa3b2";
const MAX_SERIES = 7; // plus "Other"
const MAX_SCATTER_COLOURS = 3;
const MAX_CATEGORIES = 30;

interface Series {
  name: string;
  colour: string;
  values: Map<string, number>;
}

/** Round axis values from zero to at least `max`. */
function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const n = Math.ceil(max / step - 1e-9);
  return Array.from({ length: n + 1 }, (_, i) => +(i * step).toPrecision(12));
}

/** Round axis values that cover zero and every value. */
function axis(lo: number, hi: number): number[] {
  const up = niceTicks(Math.max(hi, 0), lo < 0 ? 3 : 4);
  if (lo >= 0) return up;
  const step = hi > 0 ? up[1] - up[0] : niceTicks(-lo, 4)[1];
  const down = Array.from({ length: Math.ceil(-lo / step - 1e-9) }, (_, i) => -step * (i + 1)).reverse();
  return [...down, ...(hi > 0 ? up : [0])];
}

function key(v: unknown): string {
  return v === null || v === undefined ? "(missing)" : String(v);
}

/** Group rows into an ordered category list and series. Rows are [d0, (d1), m0, m1...]. */
function buildSeries(result: ChartResult, dims: number, measureIndex: number, additive: boolean): { cats: string[]; series: Series[]; left: number } {
  const cats: string[] = [];
  const seen = new Set<string>();
  for (const r of result.rows) {
    const k = key(r[0]);
    if (!seen.has(k)) { seen.add(k); cats.push(k); }
  }
  if (dims < 2) {
    const values = new Map<string, number>();
    for (const r of result.rows) if (r[dims + measureIndex] !== null) values.set(key(r[0]), Number(r[dims + measureIndex]) || 0);
    return { cats, series: [{ name: result.columns[dims + measureIndex], colour: SINGLE, values }], left: 0 };
  }
  const totals = new Map<string, number>();
  for (const r of result.rows) totals.set(key(r[1]), (totals.get(key(r[1])) ?? 0) + Math.abs(Number(r[2]) || 0));
  const names = [...totals.keys()];
  // Colour follows the entity, so series order is by name, not by size.
  const top = new Set([...names].sort((a, b) => (totals.get(b)! - totals.get(a)!)).slice(0, MAX_SERIES));
  const kept = names.filter((n) => top.has(n)).sort();
  const series: Series[] = kept.map((n, i) => ({ name: n, colour: SERIES[i], values: new Map() }));
  const other: Series = { name: "Other", colour: OTHER, values: new Map() };
  const byName = new Map(series.map((s) => [s.name, s]));
  for (const r of result.rows) {
    const s = byName.get(key(r[1])) ?? other;
    const c = key(r[0]);
    if (r[2] === null) continue;
    s.values.set(c, (s.values.get(c) ?? 0) + (Number(r[2]) || 0));
  }
  // Averages and extremes cannot be added up, so the rest are left out instead.
  const left = names.length - kept.length;
  if (other.values.size && additive) series.push(other);
  return { cats, series, left: additive ? 0 : left };
}

function Legend({ series }: { series: { name: string; colour: string }[] }) {
  if (series.length < 2) return null;
  return (
    <div className="legend">
      {series.map((s) => (
        <span key={s.name}><i style={{ background: s.colour }} />{formatValue(s.name)}</span>
      ))}
    </div>
  );
}

/** Called with the raw values of the clicked mark's dimensions; undefined where the mark has none. */
export type PickHandler = (values: unknown[]) => void;

function CartesianChart({ result, type, dims, width, height, measureIndex, ordered, stacked, onPick }: {
  result: ChartResult; type: ChartType; dims: number; width: number; height: number; measureIndex: number; ordered: boolean; stacked: boolean;
  onPick?: PickHandler;
}) {
  const [tip, show, hide] = useTooltip();
  const { cats: all, series, left: unseen } = buildSeries(result, dims, measureIndex, stacked);
  const raw0 = new Map(result.rows.map((r) => [key(r[0]), r[0]]));
  const raw1 = new Map(result.rows.map((r) => [key(r[1]), r[1]]));
  const pick = onPick
    ? (c: string, s: string) => { hide(); onPick([raw0.get(c), dims >= 2 && s !== "Other" ? raw1.get(s) : undefined]); }
    : undefined;
  const pickClass = pick ? "pickable" : undefined;
  const bars = type === "column" || type === "bar";
  // Categories come largest first, so only the long tail is cut. Dates and numbers are never cut.
  const truncated = !ordered && bars && all.length > MAX_CATEGORIES;
  const cats = truncated ? all.slice(0, MAX_CATEGORIES) : all;
  const stack = type === "area" || (bars && stacked);
  const value = (s: Series, c: string) => s.values.get(c);
  const sums = cats.map((c) => series.reduce((t, s) => { const v = value(s, c) ?? 0; return v < 0 ? [t[0] + v, t[1]] : [t[0], t[1] + v]; }, [0, 0]));
  const each = series.flatMap((s) => cats.map((c) => value(s, c) ?? 0));
  const ticks = stack ? axis(Math.min(0, ...sums.map((t) => t[0])), Math.max(0, ...sums.map((t) => t[1]))) : axis(Math.min(0, ...each), Math.max(0, ...each));
  const [lo, hi] = [ticks[0], ticks[ticks.length - 1]];
  const horizontal = type === "bar";
  const left = horizontal ? Math.min(150, width * 0.3) : 52;
  const bottom = horizontal ? 24 : 30;
  const plotW = width - left - 12;
  const plotH = height - bottom - 10;
  const band = (horizontal ? plotH : plotW) / Math.max(1, cats.length);
  /** Position of a value along the value axis, in pixels from the left or the top. */
  const at = (v: number) => (horizontal ? left + ((v - lo) / (hi - lo || 1)) * plotW : 10 + (1 - (v - lo) / (hi - lo || 1)) * plotH);
  const labelEvery = Math.max(1, Math.ceil(cats.length / Math.max(1, Math.floor(horizontal ? plotH / 16 : plotW / 84))));
  const named = (c: string, s: Series, v: number | undefined) =>
    `${formatValue(c)}${dims > 1 ? `, ${formatValue(s.name)}` : ""}: ${v === undefined ? "no rows" : formatNumber(v)}`;
  const marks: ReactNode[] = [];

  if (bars) {
    const lanes = stack ? 1 : series.length;
    const group = band - Math.min(8, band * 0.2);
    const lane = group / lanes;
    cats.forEach((c, i) => {
      let up = 0, down = 0;
      series.forEach((s, j) => {
        const v = value(s, c);
        if (!v) return;
        const start = stack ? (v < 0 ? down : up) : 0;
        if (v < 0) down += v; else up += v;
        const [p, q] = [at(start), at(start + v)];
        const long = Math.max(1, Math.abs(q - p) - (stack && series.length > 1 ? 2 : 0)); // 2px gap between stacked parts
        const across = (horizontal ? 10 : left) + band * i + (band - group) / 2 + (stack ? 0 : lane * j);
        const thick = Math.max(1, lane - (lanes > 1 ? Math.min(2, lane * 0.15) : 0));
        const near = Math.min(p, q);
        marks.push(
          <rect key={`${i}-${s.name}`} fill={s.colour} rx={2} className={pickClass}
            {...(horizontal ? { x: near, y: across, width: long, height: thick } : { x: across, y: near, width: thick, height: long })}
            onClick={() => pick?.(c, s.name)} onMouseMove={(e) => show(e, named(c, s, v))} onMouseLeave={hide} />,
        );
      });
    });
  } else {
    const x = (i: number) => left + band * i + band / 2;
    const base = cats.map(() => 0);
    const dots: ReactNode[] = [];
    series.forEach((s) => {
      // A gap in the line where a period has no rows, unless the chart adds up.
      const ys = cats.map((c, i) => { const v = value(s, c); return stack ? base[i] + (v ?? 0) : v; });
      let line = "";
      ys.forEach((v, i) => { if (v !== undefined) line += `${line && (stack || ys[i - 1] !== undefined) ? "L" : "M"}${x(i)},${at(v)}`; });
      if (type === "area") {
        const lower = base.map((v, i) => `${x(i)},${at(v)}`).reverse().join("L");
        marks.push(<path key={`a${s.name}`} d={`${line}L${lower}Z`} fill={s.colour} opacity={0.22} />);
      }
      marks.push(<path key={`l${s.name}`} d={line} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" />);
      ys.forEach((v, i) => {
        if (v === undefined) return;
        const seen = cats.length <= 60;
        dots.push(
          <g key={`p${s.name}${i}`} className={pickClass} onClick={() => pick?.(cats[i], s.name)}
            onMouseMove={(e) => show(e, named(cats[i], s, value(s, cats[i])))} onMouseLeave={hide}>
            <circle cx={x(i)} cy={at(v)} r={Math.max(6, Math.min(12, band / 2))} fill="transparent" />
            <circle cx={x(i)} cy={at(v)} r={seen ? 3.5 : 1.5} fill={s.colour} stroke="#fff" strokeWidth={seen ? 1.5 : 0} />
          </g>,
        );
      });
      if (stack) ys.forEach((v, i) => (base[i] = v ?? base[i]));
    });
    marks.push(...dots);
  }

  const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  const span = ordered ? periodSpan(all) : 0;
  const label = (c: string) => (span ? formatDate(new Date(`${c.slice(0, 10)}T00:00:00Z`), span) : formatValue(c));
  return (
    <div className="chart-view">
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={`${type} chart`}>
        {ticks.map((t) => horizontal ? (
          <g key={t}>
            <line x1={at(t)} x2={at(t)} y1={10} y2={10 + plotH} className={t ? "grid-line" : "axis-line"} />
            <text x={at(t)} y={height - 6} textAnchor="middle" className="axis-label">{formatNumber(t)}</text>
          </g>
        ) : (
          <g key={t}>
            <line x1={left} x2={left + plotW} y1={at(t)} y2={at(t)} className={t ? "grid-line" : "axis-line"} />
            <text x={left - 8} y={at(t) + 4} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
          </g>
        ))}
        {marks}
        {cats.map((c, i) => (i % labelEvery ? null : horizontal ? (
          <text key={c} x={left - 8} y={10 + band * i + band / 2 + 4} textAnchor="end" className="axis-label">{short(label(c), Math.floor(left / 7))}</text>
        ) : (
          <text key={c} x={left + band * i + band / 2} y={height - 8} textAnchor="middle" className="axis-label">{short(label(c), 14)}</text>
        )))}
      </svg>
      {unseen > 0 && <p className="muted small">{MAX_SERIES} of {MAX_SERIES + unseen} values shown. Choose the table for all of them.</p>}
      {truncated && <p className="muted small">The {MAX_CATEGORIES} largest of {all.length} values. Choose the table for all of them.</p>}
      {tip}
    </div>
  );
}

/** Days between two neighbouring periods, as a hint for how to write them. 0 when they are not dates. */
function periodSpan(cats: string[]): number {
  const dates = cats.filter((c) => /^\d{4}-\d{2}-\d{2}/.test(c));
  if (!dates.length || dates.length < cats.length - 1) return 0;
  if (dates.every((d) => d.slice(5, 10) === "01-01") && dates.length > 1) return 4 * 365;
  return dates.every((d) => d.slice(8, 10) === "01") && dates.length > 1 ? 100 : 1;
}

function ScatterChart({ result, width, height }: { result: ChartResult; width: number; height: number }) {
  const [tip, show, hide] = useTooltip();
  // Columns are dimensions then measures; numbers are the columns where every value is numeric.
  const numCols = result.columns.map((_, i) => i).filter((i) => result.rows.every((r) => r[i] === null || typeof r[i] === "number"));
  const catCol = result.columns.findIndex((_, i) => !numCols.includes(i));
  if (numCols.length < 2) return <div className="chart-empty">A scatter chart needs two numbers</div>;
  const [xi, yi, si] = numCols;
  const rows = result.rows.filter((r) => r[xi] !== null && r[yi] !== null);
  const xs = rows.map((r) => Number(r[xi]));
  const ys = rows.map((r) => Number(r[yi]));
  const [x0, x1] = [Math.min(...xs), Math.max(...xs)];
  const [y0, y1] = [Math.min(0, ...ys), Math.max(...ys)];
  const left = 48, bottom = 30;
  const plotW = width - left - 12, plotH = height - bottom - 10;
  const px = (v: number) => left + ((v - x0) / (x1 - x0 || 1)) * plotW;
  const py = (v: number) => 10 + plotH - ((v - y0) / (y1 - y0 || 1)) * plotH;
  const sizes = si !== undefined ? rows.map((r) => Number(r[si]) || 0) : [];
  const smax = Math.max(1, ...sizes);
  // Up to three colours for the category, the rest grey.
  const counts = new Map<string, number>();
  if (catCol >= 0) rows.forEach((r) => counts.set(key(r[catCol]), (counts.get(key(r[catCol])) ?? 0) + 1));
  const top = [...counts.keys()].sort((a, b) => counts.get(b)! - counts.get(a)!).slice(0, MAX_SCATTER_COLOURS).sort();
  const colour = (r: unknown[]) => (catCol < 0 ? SINGLE : top.includes(key(r[catCol])) ? SERIES[top.indexOf(key(r[catCol]))] : OTHER);
  const legend = catCol < 0 ? [] : [...top.map((n, i) => ({ name: n, colour: SERIES[i] })), ...(counts.size > top.length ? [{ name: "Other", colour: OTHER }] : [])];
  const yt = niceTicks(y1);
  return (
    <div className="chart-view">
      <Legend series={legend} />
      <svg width={width} height={height} role="img" aria-label="Scatter chart">
        {yt.filter((t) => t <= y1).map((t) => (
          <g key={t}>
            <line x1={left} x2={left + plotW} y1={py(t)} y2={py(t)} className="grid-line" />
            <text x={left - 6} y={py(t) + 4} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
          </g>
        ))}
        {rows.map((r, i) => (
          <circle key={i} cx={px(Number(r[xi]))} cy={py(Number(r[yi]))}
            r={si !== undefined ? 3 + 9 * Math.sqrt((Number(r[si]) || 0) / smax) : 4}
            fill={colour(r)} fillOpacity={0.75} stroke="#fff" strokeWidth={1}
            onMouseMove={(e) => show(e, result.columns.map((c, j) => `${c}: ${formatValue(r[j])}`).join(" · "))}
            onMouseLeave={hide} />
        ))}
        <text x={left} y={height - 6} className="axis-label">{formatNumber(x0)}</text>
        <text x={left + plotW / 2} y={height - 6} textAnchor="middle" className="axis-title">{result.columns[xi]}</text>
        <text x={left + plotW} y={height - 6} textAnchor="end" className="axis-label">{formatNumber(x1)}</text>
        <text x={4} y={8} className="axis-title">{result.columns[yi]}</text>
      </svg>
      {tip}
    </div>
  );
}

export function ResultTable({ result, pickColumns = 0, onPick }: { result: ChartResult; pickColumns?: number; onPick?: PickHandler }) {
  return (
    <div className="result-table">
      <table>
        <thead><tr>{result.columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>
          {result.rows.slice(0, 500).map((r, i) => (
            <tr key={i}>{r.map((v, j) => {
              const pickable = onPick && j < pickColumns;
              const cls = [typeof v === "number" ? "num" : "", pickable ? "pickable-cell" : ""].join(" ").trim();
              return (
                <td key={j} className={cls} onClick={pickable ? () => onPick(r.slice(0, pickColumns).map((x, k) => (k === j ? x : undefined))) : undefined}>
                  {formatValue(v)}
                </td>
              );
            })}</tr>
          ))}
        </tbody>
      </table>
      {result.rows.length > 500 && <p className="muted small">Showing 500 of {result.rows.length} rows.</p>}
    </div>
  );
}

export default function ChartView({ result, type, dims, width, ordered = false, height = 300, onPick, onPickRange }: {
  result: ChartResult; type: ChartType; dims: number; width: number; ordered?: boolean; height?: number; onPick?: PickHandler;
  /** Timeline only: the first and last periods of a dragged range. */
  onPickRange?: (first: unknown, last: unknown) => void;
}) {
  if (!result.rows.length) return <div className="chart-empty">No rows match</div>;
  if (type === "pie") return <PieChart result={result} width={width} height={height} onPick={onPick} />;
  if (type === "box") return <BoxChart result={result} dims={dims} width={width} height={height} onPick={onPick} />;
  if (type === "timeline") return <TimelineChart result={result} width={width} height={height} onPick={onPick} onPickRange={onPickRange} />;
  if (type === "table") return <ResultTable result={result} pickColumns={dims} onPick={onPick} />;
  if (type === "scatter") return <ScatterChart result={result} width={width} height={height} />;
  if (type === "map") {
    return <MapChart rows={result.rows.map((r) => [r[0], r[dims]])} measure={result.columns[dims]} width={Math.min(width, 900)}
      height={height} onPick={onPick ? (v) => onPick([v]) : undefined} />;
  }
  const measures = result.columns.length - dims;
  // Counts and totals stack. Averages and extremes cannot be added up, so a split draws them side by side.
  const stacked = dims < 2 || /^(count(\(|$)|sum\()/.test(result.columns[dims]);
  // Measures with different scales never share an axis: one chart per measure.
  const count = dims >= 2 ? 1 : measures;
  return (
    <div className="small-multiples">
      {Array.from({ length: count }, (_, m) => (
        <div key={m}>
          {count > 1 && <h4 className="multiple-title">{result.columns[dims + m]}</h4>}
          <CartesianChart result={result} type={type} dims={dims} width={width} height={count > 1 ? Math.round(height * 0.66) : height}
            measureIndex={m} ordered={ordered} stacked={stacked} onPick={onPick} />
        </div>
      ))}
    </div>
  );
}
