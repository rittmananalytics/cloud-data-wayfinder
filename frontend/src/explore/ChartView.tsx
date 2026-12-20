import { ReactNode } from "react";
import { ChartResult } from "../api";
import { ChartType } from "./chartPick";
import { formatNumber, formatValue } from "./format";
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

function niceTicks(max: number, count = 4): number[] {
  if (max <= 0) return [0];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = 0; v <= max + step * 0.001; v += step) out.push(v);
  if (out[out.length - 1] < max) out.push(out[out.length - 1] + step);
  return out;
}

function key(v: unknown): string {
  return v === null || v === undefined ? "(missing)" : String(v);
}

/** Group rows into an ordered category list and series. Rows are [d0, (d1), m0, m1...]. */
function buildSeries(result: ChartResult, dims: number, measureIndex: number): { cats: string[]; series: Series[] } {
  const cats: string[] = [];
  const seen = new Set<string>();
  for (const r of result.rows) {
    const k = key(r[0]);
    if (!seen.has(k)) { seen.add(k); cats.push(k); }
  }
  if (dims < 2) {
    const values = new Map<string, number>();
    for (const r of result.rows) values.set(key(r[0]), Number(r[dims + measureIndex]) || 0);
    return { cats, series: [{ name: result.columns[dims + measureIndex], colour: SINGLE, values }] };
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
    s.values.set(c, (s.values.get(c) ?? 0) + (Number(r[2]) || 0));
  }
  if (other.values.size) series.push(other);
  return { cats, series };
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

function CartesianChart({ result, type, dims, width, height, measureIndex, ordered, onPick }: {
  result: ChartResult; type: ChartType; dims: number; width: number; height: number; measureIndex: number; ordered: boolean;
  onPick?: PickHandler;
}) {
  const [tip, show, hide] = useTooltip();
  let { cats, series } = buildSeries(result, dims, measureIndex);
  const raw0 = new Map(result.rows.map((r) => [key(r[0]), r[0]]));
  const raw1 = new Map(result.rows.map((r) => [key(r[1]), r[1]]));
  const pick = onPick
    ? (c: string, s: string) => onPick([raw0.get(c), dims >= 2 && s !== "Other" ? raw1.get(s) : undefined])
    : undefined;
  const pickClass = pick ? "pickable" : undefined;
  // Unordered categories come largest first, so only the long tail is cut. Dates and numbers are never cut.
  const truncated = !ordered && (type === "column" || type === "bar") && cats.length > MAX_CATEGORIES;
  if (truncated) cats = cats.slice(0, MAX_CATEGORIES);
  const stacked = type === "column" || type === "bar" || type === "area";
  const totals = cats.map((c) => series.reduce((s, ser) => s + Math.max(0, ser.values.get(c) ?? 0), 0));
  const max = stacked ? Math.max(0, ...totals) : Math.max(0, ...series.flatMap((s) => [...s.values.values()]));
  const ticks = niceTicks(max);
  const top = ticks[ticks.length - 1] || 1;
  const horizontal = type === "bar";
  const left = horizontal ? 120 : 48;
  const bottom = horizontal ? 22 : 34;
  const plotW = width - left - 12;
  const plotH = height - bottom - 10;
  const band = (horizontal ? plotH : plotW) / Math.max(1, cats.length);
  const val = (v: number) => (v / top) * (horizontal ? plotW : plotH);
  const labelEvery = Math.max(1, Math.ceil(cats.length / Math.floor((horizontal ? plotH / 16 : plotW / 70))));
  const marks: ReactNode[] = [];

  if (type === "line" || type === "area") {
    const x = (i: number) => left + band * i + band / 2;
    const base = cats.map(() => 0);
    series.forEach((s) => {
      const ys = cats.map((c, i) => {
        const v = s.values.get(c) ?? 0;
        return stacked ? base[i] + v : v;
      });
      const pts = ys.map((v, i) => `${x(i)},${10 + plotH - val(v)}`).join(" ");
      if (type === "area") {
        const lower = base.map((v, i) => `${x(i)},${10 + plotH - val(v)}`).reverse().join(" ");
        marks.push(<polygon key={`a${s.name}`} points={`${pts} ${lower}`} fill={s.colour} opacity={0.35} />);
      }
      marks.push(<polyline key={`l${s.name}`} points={pts} fill="none" stroke={s.colour} strokeWidth={2} strokeLinejoin="round" />);
      if (cats.length <= 60) {
        ys.forEach((v, i) =>
          marks.push(
            <circle key={`p${s.name}${i}`} cx={x(i)} cy={10 + plotH - val(v)} r={3} fill={s.colour} stroke="#fff" strokeWidth={1}
              className={pickClass} onClick={() => { hide(); pick?.(cats[i], s.name); }}
              onMouseMove={(e) => show(e, `${formatValue(cats[i])} · ${formatValue(s.name)}: ${formatNumber(s.values.get(cats[i]) ?? 0)}`)}
              onMouseLeave={hide} />,
          ),
        );
      }
      if (stacked) ys.forEach((v, i) => (base[i] = v));
    });
  } else {
    const gap = Math.min(8, band * 0.2);
    cats.forEach((c, i) => {
      let acc = 0;
      series.forEach((s) => {
        const v = Math.max(0, s.values.get(c) ?? 0);
        if (!v) return;
        const a = val(acc);
        const len = Math.max(1, val(v) - 2); // 2px surface gap between stacked segments
        const tipText = `${formatValue(c)}${series.length > 1 ? ` · ${formatValue(s.name)}` : ""}: ${formatNumber(v)}`;
        marks.push(
          horizontal ? (
            <rect key={`${i}${s.name}`} x={left + a} y={10 + band * i + gap / 2} width={len} height={band - gap} fill={s.colour} rx={2}
              className={pickClass} onClick={() => { hide(); pick?.(c, s.name); }}
              onMouseMove={(e) => show(e, tipText)} onMouseLeave={hide} />
          ) : (
            <rect key={`${i}${s.name}`} x={left + band * i + gap / 2} y={10 + plotH - a - len} width={band - gap} height={len} fill={s.colour} rx={2}
              className={pickClass} onClick={() => { hide(); pick?.(c, s.name); }}
              onMouseMove={(e) => show(e, tipText)} onMouseLeave={hide} />
          ),
        );
        acc += v;
      });
    });
  }

  const short = (s: string, n: number) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);
  return (
    <div className="chart-view">
      <Legend series={series} />
      <svg width={width} height={height} role="img" aria-label={`${type} chart`}>
        {ticks.map((t) =>
          horizontal ? (
            <g key={t}>
              <line x1={left + val(t)} x2={left + val(t)} y1={10} y2={10 + plotH} className="grid-line" />
              <text x={left + val(t)} y={height - 6} textAnchor="middle" className="axis-label">{formatNumber(t)}</text>
            </g>
          ) : (
            <g key={t}>
              <line x1={left} x2={left + plotW} y1={10 + plotH - val(t)} y2={10 + plotH - val(t)} className="grid-line" />
              <text x={left - 6} y={14 + plotH - val(t)} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
            </g>
          ),
        )}
        {marks}
        {cats.map((c, i) =>
          i % labelEvery ? null : horizontal ? (
            <text key={c} x={left - 6} y={10 + band * i + band / 2 + 4} textAnchor="end" className="axis-label">{short(formatValue(c), 18)}</text>
          ) : (
            <text key={c} x={left + band * i + band / 2} y={height - bottom + 16} textAnchor="middle" className="axis-label">{short(formatValue(c), 12)}</text>
          ),
        )}
      </svg>
      {truncated && <p className="muted small">Showing the first {MAX_CATEGORIES} values. Use the table for all of them.</p>}
      {tip}
    </div>
  );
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
  if (!result.rows.length) return <div className="chart-empty">No records match</div>;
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
  // Measures with different scales never share an axis: one chart per measure.
  const count = dims >= 2 ? 1 : measures;
  return (
    <div className="small-multiples">
      {Array.from({ length: count }, (_, m) => (
        <div key={m}>
          {count > 1 && <h4 className="multiple-title">{result.columns[dims + m]}</h4>}
          <CartesianChart result={result} type={type} dims={dims} width={width} height={count > 1 ? Math.round(height * 0.66) : height}
            measureIndex={m} ordered={ordered} onPick={onPick} />
        </div>
      ))}
    </div>
  );
}
