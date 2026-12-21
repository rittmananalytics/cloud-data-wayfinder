import { ReactNode, useState } from "react";
import { Attribute, Bucket, TopValue } from "../api";
import { formatBound, formatNumber, formatValue, percent } from "./format";

// Shared hover tooltip. Fixed position so it is never clipped by a tile.
export function useTooltip(): [ReactNode, (e: React.MouseEvent, text: string) => void, () => void] {
  const [tip, setTip] = useState<{ x: number; y: number; text: string } | null>(null);
  const node = tip ? (
    <div className="chart-tip" style={{ left: tip.x + 12, top: tip.y + 12 }}>
      {tip.text}
    </div>
  ) : null;
  return [node, (e, text) => setTip({ x: e.clientX, y: e.clientY, text }), () => setTip(null)];
}

interface HistogramProps {
  attr: Attribute;
  base?: Bucket[];
  width: number;
  height: number;
  selected?: { lo?: number | null; hi?: number | null } | null;
  onPick?: (b: Bucket, extend: boolean) => void;
  axis?: boolean;
}

/** Column histogram. The unrefined distribution shows as a pale shape behind the refined one. */
export function Histogram({ attr, base, width, height, selected, onPick, axis = true }: HistogramProps) {
  const [tip, show, hide] = useTooltip();
  const buckets = attr.histogram;
  if (!buckets.length) return <div className="chart-empty">No range to chart</div>;
  const ghost = base && base.length === buckets.length ? base : undefined;
  // Each shape is scaled to its own tallest bar, so a small refined set stays readable
  // against the full distribution behind it.
  const max = Math.max(1, ...buckets.map((b) => b.count));
  const gmax = Math.max(1, ...(ghost ?? []).map((b) => b.count));
  const labelH = axis ? 16 : 0;
  const plotH = height - labelH;
  const gap = 2;
  const bw = width / buckets.length;
  const inSel = (b: Bucket) =>
    selected && (selected.lo === null || selected.lo === undefined || b.from >= selected.lo - 1e-9) &&
    (selected.hi === null || selected.hi === undefined || b.to <= selected.hi + 1e-9);
  return (
    <div className="histogram">
      <svg width={width} height={height} role="img" aria-label={`Distribution of ${attr.name}`}>
        {buckets.map((b, i) => {
          const h = (b.count / max) * (plotH - 2);
          const gh = ghost ? (ghost[i].count / gmax) * (plotH - 2) : 0;
          const x = i * bw + gap / 2;
          const w = Math.max(1, bw - gap);
          return (
            <g
              key={i}
              className={onPick ? "pickable" : undefined}
              onClick={(e) => onPick?.(b, e.shiftKey)}
              onMouseMove={(e) => show(e, `${formatBound(attr, b.from)} – ${formatBound(attr, b.to)}: ${b.count.toLocaleString()}`)}
              onMouseLeave={hide}
            >
              <rect x={i * bw} y={0} width={bw} height={plotH} fill="transparent" />
              {ghost && <rect x={x} y={plotH - gh} width={w} height={gh} className="bar-ghost" rx={1} />}
              <rect x={x} y={plotH - h} width={w} height={h} className={inSel(b) ? "hist-bar selected" : "hist-bar"} rx={1} />
            </g>
          );
        })}
        <line x1={0} x2={width} y1={plotH + 0.5} y2={plotH + 0.5} className="axis-line" />
        {axis && (
          <>
            <text x={0} y={height - 3} className="axis-label">{formatBound(attr, buckets[0].from)}</text>
            <text x={width} y={height - 3} className="axis-label" textAnchor="end">
              {formatBound(attr, buckets[buckets.length - 1].to)}
            </text>
          </>
        )}
      </svg>
      {tip}
    </div>
  );
}

interface BarListProps {
  values: TopValue[];
  total: number;
  distinct?: number | null;
  limit: number;
  selected?: unknown[];
  onPick?: (v: TopValue) => void;
}

/** Horizontal bars for the most common values, with the number of other values below. */
export function BarList({ values, total, distinct, limit, selected = [], onPick }: BarListProps) {
  const shown = values.slice(0, limit);
  const max = Math.max(1, ...shown.map((v) => v.count));
  const others = Math.max(0, (distinct ?? values.length) - shown.length);
  const sel = new Set(selected.map((s) => String(s)));
  return (
    <div className="bar-list">
      {shown.map((v) => (
        <button
          key={String(v.value)}
          className={`bar-row${sel.has(String(v.value)) ? " selected" : ""}`}
          onClick={() => onPick?.(v)}
          disabled={!onPick}
          title={`${formatValue(v.value)}: ${v.count.toLocaleString()} (${percent(v.count, total)})`}
        >
          <span className="bar-label">{formatValue(v.value)}</span>
          <span className="bar-track">
            <span className="bar-fill" style={{ width: `${(v.count / max) * 100}%` }} />
          </span>
          <span className="bar-count">{formatNumber(v.count)}</span>
        </button>
      ))}
      {others > 0 && <div className="bar-others">{others.toLocaleString()} other values</div>}
      {!shown.length && <div className="chart-empty">No values</div>}
    </div>
  );
}

/** Points on a plain longitude/latitude grid, sized by count. No base map. */
export function PointMap({ points, width, height }: { points: { x: number; y: number; count: number }[]; width: number; height: number }) {
  const [tip, show, hide] = useTooltip();
  if (!points.length) return <div className="chart-empty">No locations</div>;
  const xs = points.map((p) => p.x);
  const ys = points.map((p) => p.y);
  let [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
  const pad = Math.max(0.01, (x1 - x0) * 0.08, (y1 - y0) * 0.08);
  x0 -= pad; x1 += pad; y0 -= pad; y1 += pad;
  // Keep the shape right for the mid latitude.
  const k = Math.cos((((y0 + y1) / 2) * Math.PI) / 180) || 1;
  const sx = width / ((x1 - x0) * k);
  const sy = height / (y1 - y0);
  const s = Math.min(sx, sy);
  const ox = (width - (x1 - x0) * k * s) / 2;
  const oy = (height - (y1 - y0) * s) / 2;
  const maxN = Math.max(...points.map((p) => p.count));
  return (
    <div className="point-map">
      <svg width={width} height={height} role="img" aria-label="Map of locations">
        <rect width={width} height={height} className="map-bg" />
        {[...points].sort((a, b) => a.count - b.count).map((p, i) => (
          <circle
            key={i}
            cx={ox + (p.x - x0) * k * s}
            cy={height - oy - (p.y - y0) * s}
            r={2 + 4 * Math.sqrt(p.count / maxN)}
            className="map-point"
            onMouseMove={(e) => show(e, `${p.y.toFixed(2)}, ${p.x.toFixed(2)}: ${p.count.toLocaleString()}`)}
            onMouseLeave={hide}
          />
        ))}
      </svg>
      {tip}
    </div>
  );
}

/** Box plot from APPROX_QUANTILES(x, 4): min, Q1, median, Q3, max. */
export function BoxPlot({ attr, width, height }: { attr: Attribute; width: number; height: number }) {
  const q = (attr.quartiles ?? []).map(Number);
  if (q.length !== 5 || q.some((v) => !isFinite(v))) return <div className="chart-empty">No quartiles</div>;
  const [lo, q1, med, q3, hi] = q;
  const span = hi - lo || 1;
  const x = (v: number) => 12 + ((v - lo) / span) * (width - 24);
  const mid = (height - 18) / 2;
  const bh = Math.min(40, height / 2);
  const label = (v: number) => formatNumber(v);
  return (
    <svg width={width} height={height} role="img" aria-label={`Box plot of ${attr.name}`}>
      <line x1={x(lo)} x2={x(q1)} y1={mid} y2={mid} className="box-whisker" />
      <line x1={x(q3)} x2={x(hi)} y1={mid} y2={mid} className="box-whisker" />
      <line x1={x(lo)} x2={x(lo)} y1={mid - 8} y2={mid + 8} className="box-whisker" />
      <line x1={x(hi)} x2={x(hi)} y1={mid - 8} y2={mid + 8} className="box-whisker" />
      <rect x={x(q1)} y={mid - bh / 2} width={Math.max(2, x(q3) - x(q1))} height={bh} rx={4} className="box" />
      <line x1={x(med)} x2={x(med)} y1={mid - bh / 2} y2={mid + bh / 2} className="box-median" />
      {[lo, q1, med, q3, hi].map((v, i) => (
        <text key={i} x={x(v)} y={height - 3} textAnchor={i === 0 ? "start" : i === 4 ? "end" : "middle"} className="axis-label">
          {i === 1 || i === 3 ? (Math.abs(x(v) - x(med)) < 40 ? "" : label(v)) : label(v)}
        </text>
      ))}
    </svg>
  );
}
