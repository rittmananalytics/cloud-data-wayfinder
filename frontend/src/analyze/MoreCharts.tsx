import { MouseEvent, useRef, useState } from "react";
import { ChartResult } from "../api";
import { formatDate, formatNumber, formatValue } from "./format";
import { useTooltip } from "./MiniCharts";

const SINGLE = "#4F60FF";
const SINGLE_SOFT = "#BFC6FF";
const OTHER = "#9aa3b2";
const MAX_SLICES = 7; // plus "Other"
const MAX_BOXES = 30;
// Same fixed categorical order as the other charts.
const SERIES = ["#257de0", "#f47230", "#00b894", "#f2a600", "#ee7fac", "#008a17", "#6a4ce2", "#ec4647"];

function niceTicks(lo: number, hi: number, count = 4): number[] {
  if (hi <= lo) return [lo];
  const raw = (hi - lo) / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const out = [];
  for (let v = Math.floor(lo / step) * step; v <= hi + step * 0.999; v += step) out.push(v);
  return out;
}

const keyOf = (v: unknown) => (v === null || v === undefined ? "(missing)" : String(v));

/** Donut chart of one measure over one attribute's values: the largest seven and Other. */
export function PieChart({ result, width, height, onPick }: {
  result: ChartResult; width: number; height: number; onPick?: (values: unknown[]) => void;
}) {
  const [tip, show, hide] = useTooltip();
  const rows = result.rows.map((r) => ({ raw: r[0], name: keyOf(r[0]), v: Math.max(0, Number(r[1]) || 0) })).filter((r) => r.v > 0);
  if (!rows.length) return <div className="chart-empty">Nothing to show</div>;
  const ranked = [...rows].sort((a, b) => b.v - a.v);
  const kept = ranked.slice(0, MAX_SLICES);
  const rest = ranked.slice(MAX_SLICES).reduce((s, r) => s + r.v, 0);
  // Colour follows the value's name, not its size.
  const colours = new Map([...kept].map((r) => r.name).sort().map((n, i) => [n, SERIES[i]]));
  const slices = [...kept.map((r) => ({ ...r, colour: colours.get(r.name)! })),
    ...(rest > 0 ? [{ raw: undefined, name: "Other", v: rest, colour: OTHER }] : [])];
  const total = slices.reduce((s, r) => s + r.v, 0);
  const size = Math.min(height, width * 0.55, 280);
  const R = size / 2 - 4, r0 = R * 0.58, cx = size / 2, cy = size / 2;
  let angle = -Math.PI / 2;
  const arcs = slices.map((s) => {
    const a0 = angle, a1 = angle + (s.v / total) * Math.PI * 2;
    angle = a1;
    const large = a1 - a0 > Math.PI ? 1 : 0;
    const p = (rad: number, a: number) => `${cx + rad * Math.cos(a)},${cy + rad * Math.sin(a)}`;
    const d = slices.length === 1
      ? `M${cx - R},${cy}A${R},${R} 0 1 1 ${cx + R},${cy}A${R},${R} 0 1 1 ${cx - R},${cy}M${cx - r0},${cy}A${r0},${r0} 0 1 0 ${cx + r0},${cy}A${r0},${r0} 0 1 0 ${cx - r0},${cy}Z`
      : `M${p(R, a0)}A${R},${R} 0 ${large} 1 ${p(R, a1)}L${p(r0, a1)}A${r0},${r0} 0 ${large} 0 ${p(r0, a0)}Z`;
    return { ...s, d };
  });
  const pct = (v: number) => `${Math.round((v / total) * 1000) / 10}%`;
  return (
    <div className="chart-view pie-chart">
      <svg width={size} height={size} role="img" aria-label="Pie chart">
        {arcs.map((a) => (
          <path key={a.name} d={a.d} fill={a.colour} stroke="#fff" strokeWidth={2}
            className={onPick && a.name !== "Other" ? "pickable" : undefined}
            onClick={() => { hide(); if (a.name !== "Other") onPick?.([a.raw]); }}
            onMouseMove={(e) => show(e, `${formatValue(a.name)}: ${formatNumber(a.v)} (${pct(a.v)})`)} onMouseLeave={hide} />
        ))}
        <text x={cx} y={cy - 2} textAnchor="middle" className="pie-total">{formatNumber(total)}</text>
        <text x={cx} y={cy + 14} textAnchor="middle" className="axis-label">{result.columns[1] === "count" ? "records" : result.columns[1]}</text>
      </svg>
      <ul className="pie-legend">
        {arcs.map((a) => (
          <li key={a.name}>
            <i style={{ background: a.colour }} />
            <span className="pie-name">{formatValue(a.name)}</span>
            <span className="pie-value">{formatNumber(a.v)}</span>
            <span className="muted">{pct(a.v)}</span>
          </li>
        ))}
      </ul>
      {tip}
    </div>
  );
}

/** Box plot: rows are [group?, min, q1, median, q3, max]. */
export function BoxChart({ result, dims, width, height, onPick }: {
  result: ChartResult; dims: number; width: number; height: number; onPick?: (values: unknown[]) => void;
}) {
  const [tip, show, hide] = useTooltip();
  const rows = result.rows.slice(0, MAX_BOXES)
    .map((r) => ({ raw: dims ? r[0] : undefined, name: dims ? keyOf(r[0]) : "All records", q: r.slice(dims, dims + 5).map(Number) }))
    .filter((r) => r.q.every((v) => isFinite(v)));
  if (!rows.length) return <div className="chart-empty">Nothing to show</div>;
  // Order by median so the groups read as a ranking.
  rows.sort((a, b) => b.q[2] - a.q[2]);
  const lo = Math.min(...rows.map((r) => r.q[0])), hi = Math.max(...rows.map((r) => r.q[4]));
  const ticks = niceTicks(Math.min(0, lo), hi);
  const t0 = ticks[0], t1 = ticks[ticks.length - 1] || 1;
  const left = 48, bottom = 34, plotW = width - left - 12, plotH = height - bottom - 10;
  const y = (v: number) => 10 + plotH - ((v - t0) / (t1 - t0 || 1)) * plotH;
  const band = plotW / rows.length;
  const bw = Math.min(40, band * 0.5);
  const measure = result.columns[dims + 2]?.replace(/^median\((.*)\)$/, "$1") ?? "";
  const short = (s: string) => (s.length > 12 ? `${s.slice(0, 11)}…` : s);
  const labelEvery = Math.max(1, Math.ceil(rows.length / Math.floor(plotW / 70)));
  return (
    <div className="chart-view">
      <svg width={width} height={height} role="img" aria-label={`Box plot of ${measure}`}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} className="grid-line" />
            <text x={left - 6} y={y(t) + 4} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
          </g>
        ))}
        {rows.map((r, i) => {
          const x = left + band * i + band / 2;
          const [mn, q1, md, q3, mx] = r.q;
          const text = `${formatValue(r.name)}: min ${formatNumber(mn)}, lower quartile ${formatNumber(q1)}, median ${formatNumber(md)}, upper quartile ${formatNumber(q3)}, max ${formatNumber(mx)}`;
          return (
            <g key={r.name} className={onPick && dims ? "pickable" : undefined}
              onClick={() => { hide(); if (dims) onPick?.([r.raw]); }}
              onMouseMove={(e) => show(e, text)} onMouseLeave={hide}>
              <rect x={x - band / 2} y={10} width={band} height={plotH} fill="transparent" />
              <line x1={x} x2={x} y1={y(mx)} y2={y(q3)} stroke={SINGLE} strokeWidth={2} />
              <line x1={x} x2={x} y1={y(q1)} y2={y(mn)} stroke={SINGLE} strokeWidth={2} />
              <line x1={x - bw / 4} x2={x + bw / 4} y1={y(mx)} y2={y(mx)} stroke={SINGLE} strokeWidth={2} />
              <line x1={x - bw / 4} x2={x + bw / 4} y1={y(mn)} y2={y(mn)} stroke={SINGLE} strokeWidth={2} />
              <rect x={x - bw / 2} y={y(q3)} width={bw} height={Math.max(1, y(q1) - y(q3))} fill={SINGLE_SOFT} stroke={SINGLE} strokeWidth={2} rx={2} />
              <line x1={x - bw / 2} x2={x + bw / 2} y1={y(md)} y2={y(md)} stroke={SINGLE} strokeWidth={3} />
            </g>
          );
        })}
        {rows.map((r, i) => (i % labelEvery ? null : (
          <text key={`l${r.name}`} x={left + band * i + band / 2} y={height - bottom + 16} textAnchor="middle" className="axis-label">{short(formatValue(r.name))}</text>
        )))}
      </svg>
      <p className="muted small">Box: lower to upper quartile, line: median, whiskers: minimum and maximum.</p>
      {tip}
    </div>
  );
}

/**
 * Timeline: one measure over time. Click a period to refine to it, or drag across
 * periods to refine to the range.
 */
export function TimelineChart({ result, width, height, onPick, onPickRange }: {
  result: ChartResult; width: number; height: number;
  onPick?: (values: unknown[]) => void; onPickRange?: (first: unknown, last: unknown) => void;
}) {
  const [tip, show, hide] = useTooltip();
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rows = result.rows.filter((r) => r[0] !== null && r[0] !== undefined);
  if (!rows.length) return <div className="chart-empty">No dated records</div>;
  const vals = rows.map((r) => Number(r[1]) || 0);
  const ticks = niceTicks(0, Math.max(...vals));
  const top = ticks[ticks.length - 1] || 1;
  const left = 48, bottom = 34, plotW = width - left - 12, plotH = height - bottom - 10;
  const step = plotW / Math.max(1, rows.length - 1);
  const x = (i: number) => left + (rows.length === 1 ? plotW / 2 : step * i);
  const y = (v: number) => 10 + plotH - (v / top) * plotH;
  const line = vals.map((v, i) => `${i ? "L" : "M"}${x(i)},${y(v)}`).join("");
  const area = `${line}L${x(rows.length - 1)},${y(0)}L${x(0)},${y(0)}Z`;
  const indexAt = (e: MouseEvent) => {
    const box = svgRef.current?.getBoundingClientRect();
    if (!box) return 0;
    return Math.max(0, Math.min(rows.length - 1, Math.round((e.clientX - box.left - left) / (step || 1))));
  };
  const times = rows.map((r) => Date.parse(String(r[0]).replace(" ", "T").slice(0, 19) + "Z"));
  const span = (times[times.length - 1] - times[0]) / 86400_000;
  const label = (i: number) => (isNaN(times[i]) ? formatValue(rows[i][0]) : formatDate(new Date(times[i]), Math.min(span, 365)));
  const labelIdx = [0, Math.floor((rows.length - 1) / 2), rows.length - 1].filter((v, i, a) => a.indexOf(v) === i);
  const sel = drag ? [Math.min(...drag), Math.max(...drag)] : null;
  const interactive = !!(onPick || onPickRange);

  function finish() {
    if (!drag) return;
    const [a, b] = [Math.min(...drag), Math.max(...drag)];
    setDrag(null);
    if (a === b) onPick?.([rows[a][0]]);
    else onPickRange?.(rows[a][0], rows[b][0]);
  }

  return (
    <div className="chart-view">
      <svg ref={svgRef} width={width} height={height} role="img" aria-label="Timeline chart"
        className={interactive ? "timeline pickable" : "timeline"}
        onMouseDown={(e) => { if (interactive) { e.preventDefault(); const i = indexAt(e); setDrag([i, i]); } }}
        onMouseMove={(e) => {
          const i = indexAt(e);
          if (drag) setDrag([drag[0], i]);
          show(e, `${label(i)}: ${formatNumber(vals[i])}`);
        }}
        onMouseUp={finish}
        onMouseLeave={() => { hide(); setDrag(null); }}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={left + plotW} y1={y(t)} y2={y(t)} className="grid-line" />
            <text x={left - 6} y={y(t) + 4} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
          </g>
        ))}
        {sel && <rect x={x(sel[0]) - step / 2} y={10} width={x(sel[1]) - x(sel[0]) + step} height={plotH} fill={SINGLE} opacity={0.12} />}
        <path d={area} fill={SINGLE_SOFT} opacity={0.5} />
        <path d={line} fill="none" stroke={SINGLE} strokeWidth={2} strokeLinejoin="round" />
        {labelIdx.map((i) => (
          <text key={i} x={x(i)} y={height - bottom + 16} className="axis-label"
            textAnchor={i === 0 ? "start" : i === rows.length - 1 ? "end" : "middle"}>{label(i)}</text>
        ))}
      </svg>
      {interactive && <p className="muted small">Click a period, or drag across periods, to refine.</p>}
      {tip}
    </div>
  );
}
