import { Attribute } from "../api";
import { formatBound } from "./format";

/** Bars with no axis: `counts` in front, `base` (all rows) as a pale shape behind. */
export function Bars({ counts, base, width = 120, height = 30 }: { counts: number[]; base?: number[]; width?: number; height?: number }) {
  const back = base && base.length === counts.length ? base : undefined;
  const max = Math.max(1, ...(back ?? counts));
  const w = width / Math.max(1, counts.length);
  const gap = Math.min(2, w * 0.2);
  const bar = (n: number, i: number, cls: string) => {
    const h = n > 0 ? Math.max(1, (n / max) * height) : 0;
    return h > 0 && <rect key={`${cls}${i}`} className={cls} x={i * w + gap / 2} y={height - h} width={Math.max(0.5, w - gap)} height={h} rx={Math.min(1.5, w / 3)} />;
  };
  return (
    <svg className="spark" width={width} height={height} viewBox={`0 0 ${width} ${height}`} aria-hidden="true">
      {back?.map((n, i) => bar(n, i, "bar-ghost"))}
      {counts.map((n, i) => bar(n, i, "hist-bar"))}
    </svg>
  );
}

const counts = (a: Attribute): number[] => {
  if (a.histogram?.length) return a.histogram.map((b) => b.count);
  return (a.values ?? a.terms ?? a.top_values ?? []).slice(0, 10).map((v) => v.count);
};

/** A column's distribution, small enough for a table cell. */
export default function Spark({ attr, base, width, height }: { attr: Attribute; base?: Attribute; width?: number; height?: number }) {
  const now = counts(attr);
  if (!now.length) return null;
  let back: number[] | undefined;
  if (base?.histogram?.length && attr.histogram?.length) back = counts(base);
  else if (base) {
    // Values can change order under a filter, so match them by value.
    const all = new Map((base.values ?? base.terms ?? base.top_values ?? []).map((v) => [String(v.value), v.count]));
    back = (attr.values ?? attr.terms ?? attr.top_values ?? []).slice(0, 10).map((v) => all.get(String(v.value)) ?? v.count);
  }
  return <Bars counts={now} base={back} width={width} height={height} />;
}

/** The spread of a column in a few words: a range, or how many values it has. */
export function spread(a: Attribute): string {
  const h = a.histogram;
  if (h?.length) return `${formatBound(a, h[0].from)} to ${formatBound(a, h[h.length - 1].to)}`;
  if (a.kind === "geo" || a.kind === "record") return "";
  if (a.distinct !== null && a.distinct !== undefined) return `${a.distinct.toLocaleString()} ${a.distinct === 1 ? "value" : "values"}`;
  return "";
}
