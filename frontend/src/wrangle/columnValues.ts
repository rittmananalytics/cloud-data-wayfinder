import { api, Attribute, Bucket, TransformColumn, TransformStep } from "../api";

const BUCKETS = 20;

const typed = (kind: string, v: string | null) =>
  v === null ? null : kind === "number" ? Number(v) : kind === "boolean" ? v.toLowerCase() === "true" : v;

function histogram(pairs: [number, number][], buckets: number): Bucket[] {
  const lo = Math.min(...pairs.map((p) => p[0]));
  const hi = Math.max(...pairs.map((p) => p[0]));
  if (!pairs.length || !(hi > lo)) return [];
  const step = (hi - lo) / buckets;
  const counts = new Array<number>(buckets).fill(0);
  pairs.forEach(([v, n]) => { counts[Math.min(buckets - 1, Math.floor((v - lo) / step))] += n; });
  return counts.map((count, i) => ({ from: lo + step * i, to: lo + step * (i + 1), count }));
}

/** A column after the steps as an attribute, with its values, so the filter form can be used on it. */
export async function loadColumn(datasetId: string, steps: TransformStep[], column: TransformColumn): Promise<Attribute> {
  const found = await api.scriptValues(datasetId, steps, column.name);
  const values = found.map((v) => ({ value: typed(column.kind, v.value) as string | number | boolean | null, count: v.count }));
  // The list stops at a limit, so it draws a true histogram only when it holds every value.
  const whole = column.kind === "number" && (column.distinct ?? 0) <= values.length;
  const pairs = values.filter((v) => typeof v.value === "number" && isFinite(v.value)).map((v) => [v.value as number, v.count] as [number, number]);
  return { ...asAttribute(column), top_values: values, histogram: whole ? histogram(pairs, BUCKETS) : [] };
}

/** A column without its values, enough to name it in a filter. */
export function asAttribute(c: TransformColumn): Attribute {
  return {
    name: c.name, bq_type: c.bq_type, kind: c.kind, semantic_type: null, rows: 0, nulls: c.nulls, distinct: c.distinct,
    min: null, max: null, mean: null, quartiles: null, top_values: [], histogram: [], information_potential: 0,
  };
}

const SPARK_BARS = 14;
const SPARK_VALUES = 5;

/** Bar heights for the rows on screen: a histogram for numbers and dates, the commonest values for the rest. */
export function sparkCounts(rows: Record<string, unknown>[], c: TransformColumn): number[] {
  const values = rows.map((r) => r[c.name]).filter((v) => v !== null && v !== undefined);
  if (c.kind === "number" || c.kind === "date") {
    const pairs = values.map((v) => [c.kind === "number" ? Number(v) : Date.parse(String(v)), 1] as [number, number]).filter(([v]) => isFinite(v));
    if (!pairs.length) return [];
    const h = histogram(pairs, SPARK_BARS);
    return h.length ? h.map((b) => b.count) : [pairs.length];
  }
  const counts = new Map<string, number>();
  values.forEach((v) => { const k = typeof v === "object" ? JSON.stringify(v) : String(v); counts.set(k, (counts.get(k) ?? 0) + 1); });
  return [...counts.values()].sort((a, b) => b - a).slice(0, SPARK_VALUES);
}
