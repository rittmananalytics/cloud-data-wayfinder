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
  /** All rows, drawn pale behind the filtered ones. */
  base?: Bucket[];
  width: number;
  height: number;
  selected?: { lo?: number | null; hi?: number | null } | null;
  /** Called with the range of the clicked bar, or of the bars dragged across. Shift-click widens the selected range. */
  onPick?: (lo: number, hi: number) => void;
  /** Counts up the side and more labels along the bottom. */
  full?: boolean;
}

/** Round axis values from zero to at least `max`. */
export function niceTicks(max: number, count = 4): number[] {
  if (!(max > 0)) return [0, 1];
  const raw = max / count;
  const mag = Math.pow(10, Math.floor(Math.log10(raw)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * mag).find((s) => s >= raw) ?? raw;
  const n = Math.ceil(max / step - 1e-9);
  return Array.from({ length: n + 1 }, (_, i) => +(i * step).toPrecision(12));
}

export function Histogram({ attr, base, width, height, selected, onPick, full = false }: HistogramProps) {
  const [tip, show, hide] = useTooltip();
  const [drag, setDrag] = useState<[number, number] | null>(null);
  const buckets = attr.histogram ?? [];
  if (!buckets.length) return <div className="chart-empty">No range to chart</div>;
  const ghost = base && base.length === buckets.length ? base : undefined;
  const tallest = Math.max(1, ...buckets.map((b) => b.count), ...(ghost ?? []).map((b) => b.count));
  const ticks = full ? niceTicks(tallest, 3) : [];
  const max = full ? ticks[ticks.length - 1] : tallest;
  const left = full ? 46 : 0;
  const top = full ? 8 : 2;
  const bottom = full ? 24 : 17;
  const plotW = width - left;
  const plotH = height - bottom - top;
  const bw = plotW / buckets.length;
  const gap = Math.min(3, bw * 0.15);
  const y = (n: number) => top + plotH - (n / max) * plotH;
  const from = selected?.lo ?? -Infinity;
  const to = selected?.hi ?? Infinity;
  const dragged = drag ? [Math.min(...drag), Math.max(...drag)] : null;
  const isOut = (b: Bucket, i: number) =>
    dragged ? i < dragged[0] || i > dragged[1] : !!selected && (b.from < from - 1e-9 || b.to > to + 1e-9);
  const bar = (n: number, i: number, cls: string) => {
    if (!n) return null;
    const h = Math.max(1, (n / max) * plotH);
    return <rect x={left + i * bw + gap / 2} y={top + plotH - h} width={Math.max(0.5, bw - gap)} height={h} rx={Math.min(2.5, bw / 4)} className={cls} />;
  };
  const text = (b: Bucket, i: number) => `${formatBound(attr, b.from)} to ${formatBound(attr, b.to)}: ${b.count.toLocaleString()}` +
    (ghost ? ` of ${ghost[i].count.toLocaleString()} rows` : " rows");
  const labels = full ? Math.max(2, Math.min(7, Math.floor(plotW / 90))) : 2;
  const every = Math.max(1, Math.ceil(buckets.length / (labels - 1)));

  function finish(shift: boolean) {
    if (!drag) return;
    let lo = buckets[Math.min(...drag)].from;
    let hi = buckets[Math.max(...drag)].to;
    if (shift && selected) { lo = Math.min(lo, selected.lo ?? lo); hi = Math.max(hi, selected.hi ?? hi); }
    setDrag(null);
    onPick?.(lo, hi);
  }

  return (
    <div className="histogram">
      <svg width={width} height={height} role="img" aria-label={`Distribution of ${attr.name}`} onMouseLeave={() => { hide(); setDrag(null); }}
        onMouseUp={(e) => finish(e.shiftKey)}>
        {ticks.map((t) => (
          <g key={t}>
            <line x1={left} x2={width} y1={y(t)} y2={y(t)} className={t ? "grid-line" : "axis-line"} />
            <text x={left - 8} y={y(t) + 4} textAnchor="end" className="axis-label">{formatNumber(t)}</text>
          </g>
        ))}
        {!full && <line x1={0} x2={width} y1={top + plotH + 0.5} y2={top + plotH + 0.5} className="axis-line" />}
        {buckets.map((b, i) => (
          <g key={i} className={`bucket${onPick ? " pickable" : ""}${isOut(b, i) ? " out" : ""}`}
            onMouseDown={onPick ? (e) => { e.preventDefault(); setDrag([i, i]); } : undefined}
            onMouseMove={(e) => { show(e, text(b, i)); if (drag && drag[1] !== i) setDrag([drag[0], i]); }}>
            <rect x={left + i * bw} y={0} width={bw} height={top + plotH} fill="transparent" />
            {ghost && bar(ghost[i].count, i, "bar-ghost")}
            {bar(b.count, i, "hist-bar")}
          </g>
        ))}
        {full ? buckets.map((b, i) => (i % every || i > buckets.length - every / 2 ? null : (
          <text key={`t${i}`} x={left + i * bw} y={height - 6} className="axis-label" textAnchor={i ? "middle" : "start"}>{formatBound(attr, b.from)}</text>
        ))) : <text x={0} y={height - 3} className="axis-label">{formatBound(attr, buckets[0].from)}</text>}
        <text x={width} y={height - (full ? 6 : 3)} className="axis-label" textAnchor="end">{formatBound(attr, buckets[buckets.length - 1].to)}</text>
      </svg>
      {tip}
    </div>
  );
}

interface BarListProps {
  values: TopValue[];
  /** Counts over all rows, drawn pale behind the filtered ones. */
  base?: TopValue[];
  total: number;
  distinct?: number | null;
  limit: number;
  selected?: unknown[];
  onPick?: (v: TopValue) => void;
}

/** Horizontal bars for the most common values, with the number of other values below. */
export function BarList({ values, base, total, distinct, limit, selected = [], onPick }: BarListProps) {
  const all = new Map((base ?? []).map((v) => [String(v.value), v.count]));
  // Under a filter on this column the other values drop to zero. Keep them in the list, so they can be added.
  const now = new Set(values.map((v) => String(v.value)));
  const list = [...values, ...(base ?? []).filter((v) => !now.has(String(v.value))).map((v) => ({ ...v, count: 0 }))];
  const shown = list.slice(0, limit);
  const max = Math.max(1, ...shown.map((v) => Math.max(v.count, all.get(String(v.value)) ?? 0)));
  const others = Math.max(0, (distinct ?? list.length) - shown.length);
  const sel = new Set(selected.map((s) => String(s)));
  return (
    <div className="bar-list">
      {shown.map((v) => (
        <button key={String(v.value)} type="button" className={`bar-row${sel.has(String(v.value)) ? " selected" : ""}`}
          aria-pressed={onPick ? sel.has(String(v.value)) : undefined} onClick={() => onPick?.(v)} disabled={!onPick}
          title={`${formatValue(v.value)}: ${v.count.toLocaleString()} rows (${percent(v.count, total)})`}>
          <span className="bar-label">{formatValue(v.value)}</span>
          <span className="bar-track">
            {all.has(String(v.value)) && <span className="bar-back" style={{ width: `${(all.get(String(v.value))! / max) * 100}%` }} />}
            <span className="bar-fill" style={{ width: `${(v.count / max) * 100}%` }} />
          </span>
          <span className="bar-count">{formatNumber(v.count)}</span>
          <span className="bar-share">{percent(v.count, total)}</span>
        </button>
      ))}
      {others > 0 && <div className="bar-others">{others.toLocaleString()} other {others === 1 ? "value" : "values"}</div>}
      {!shown.length && <div className="chart-empty">No values</div>}
    </div>
  );
}

/** The middle half and median of a number, on the same scale as the histogram above it. */
export function BoxPlot({ attr, width, left = 0 }: { attr: Attribute; width: number; left?: number }) {
  const q = (attr.quartiles ?? []).map(Number);
  const h = attr.histogram ?? [];
  if (q.length !== 5 || q.some((v) => !isFinite(v)) || !h.length) return null;
  const [lo, q1, med, q3, hi] = q;
  const [from, to] = [h[0].from, h[h.length - 1].to];
  const x = (v: number) => left + ((Math.min(Math.max(v, from), to) - from) / (to - from || 1)) * (width - left - 1);
  return (
    <svg width={width} height={26} role="img" aria-label={`Middle half of ${attr.name}: ${formatNumber(q1)} to ${formatNumber(q3)}, median ${formatNumber(med)}`}>
      <line x1={x(lo)} x2={x(q1)} y1={13} y2={13} className="box-whisker" />
      <line x1={x(q3)} x2={x(hi)} y1={13} y2={13} className="box-whisker" />
      <rect x={x(q1)} y={3} width={Math.max(3, x(q3) - x(q1))} height={20} rx={5} className="box" />
      <line x1={x(med)} x2={x(med)} y1={3} y2={23} className="box-median" />
    </svg>
  );
}
