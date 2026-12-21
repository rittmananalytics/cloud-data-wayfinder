import { Attribute } from "../api";
import { formatBound, formatNumber, formatValue, KIND_LABELS, percent } from "./format";

const filled = (a: Attribute) => a.rows - a.nulls;

/** "Number", "Text, place": the kind of a column in words. */
export function kindText(a: Attribute): string {
  const kind = KIND_LABELS[a.kind] ?? a.kind;
  if (a.kind === "string" && a.semantic_type && a.semantic_type !== "string") return `${kind}, ${a.semantic_type.replace(/_/g, " ")}`;
  return kind;
}

/** A row's likely value: the median, the range of dates, or the most common value and its share. */
export function typical(a: Attribute): string {
  if (!filled(a)) return "No values";
  const top = a.top_values[0];
  if (a.kind === "number" && a.quartiles?.length === 5) return `Median ${formatNumber(Number(a.quartiles[2]))}`;
  if (a.kind === "date" && a.histogram.length) return `${formatBound(a, a.histogram[0].from)} to ${formatBound(a, a.histogram[a.histogram.length - 1].to)}`;
  if (a.kind === "text" && a.terms?.length) return `Often “${formatValue(a.terms[0].value)}”`;
  if (a.kind === "boolean") {
    const yes = a.top_values.find((v) => String(v.value).toLowerCase() === "true")?.count ?? 0;
    return `${percent(yes, filled(a))} yes`;
  }
  if (a.distinct !== null && a.distinct >= filled(a) && filled(a) > 1) return "Different on every row";
  return top ? `${formatValue(top.value)}, ${percent(top.count, filled(a))}` : "";
}

/** The figures at the top of a column's details. */
export function keyFigures(a: Attribute): [string, string][] {
  const out: [string, string][] = [];
  const q = a.quartiles ?? [];
  if (a.kind === "number" && q.length === 5) {
    out.push(["Lowest", formatNumber(Number(q[0]))], ["Median", formatNumber(Number(q[2]))]);
    if (a.mean !== null && a.mean !== undefined) out.push(["Average", formatNumber(a.mean)]);
    out.push(["Highest", formatNumber(Number(q[4]))]);
  } else if (a.kind === "date" && a.min) {
    out.push(["First", formatValue(a.min).slice(0, 16)], ["Last", formatValue(a.max).slice(0, 16)]);
  } else if (a.top_values[0]) {
    const top = a.top_values[0];
    out.push(["Most common", formatValue(top.value)], ["Its share", percent(top.count, filled(a))]);
  }
  if (a.distinct !== null && a.distinct !== undefined) out.push(["Different values", a.distinct.toLocaleString()]);
  out.push(["Missing", a.nulls.toLocaleString()]);
  if (a.anomalies) out.push([`Not a ${(a.semantic_type ?? "valid value").replace(/_/g, " ")}`, a.anomalies.toLocaleString()]);
  return out;
}

/** The middle half of a number, in words. */
export function middleHalf(a: Attribute): string {
  const q = a.quartiles ?? [];
  if (a.kind !== "number" || q.length !== 5) return "";
  return `Middle half between ${formatNumber(Number(q[1]))} and ${formatNumber(Number(q[3]))}`;
}

const RELATE_MAX = 200;
/** Text with many different values is not compared with other columns. Matches the limit in the API. */
export function canRelate(a: Attribute): boolean {
  const d = a.distinct ?? 0;
  return a.kind === "number" || a.kind === "date" || ((a.kind === "string" || a.kind === "boolean") && d > 1 && d <= RELATE_MAX);
}
