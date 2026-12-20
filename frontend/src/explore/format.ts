import { Attribute, Refinement } from "../api";

// Histogram bounds for dates are numbers: days since 1970 for DATE, seconds for DATETIME and TIMESTAMP.
export function boundToDate(attr: Attribute, n: number): Date {
  return new Date(attr.bq_type === "DATE" ? n * 86400_000 : n * 1000);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function formatDate(d: Date, spanDays = 0): string {
  if (isNaN(d.getTime())) return "?";
  const y = d.getUTCFullYear();
  if (spanDays > 3 * 365) return String(y);
  if (spanDays > 90) return `${MONTHS[d.getUTCMonth()]} ${y}`;
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${y}`;
}

export function formatNumber(n: number): string {
  if (!isFinite(n)) return "?";
  const a = Math.abs(n);
  if (a >= 1e9) return `${(n / 1e9).toFixed(1)}B`;
  if (a >= 1e6) return `${(n / 1e6).toFixed(1)}M`;
  if (a >= 1e4) return `${(n / 1e3).toFixed(0)}K`;
  if (a >= 100 || Number.isInteger(n)) return Math.round(n).toLocaleString();
  if (a >= 1) return n.toFixed(2).replace(/\.?0+$/, "");
  return n.toPrecision(2);
}

/** Label for a histogram bound or a value of an attribute. */
export function formatBound(attr: Attribute, n: number): string {
  if (attr.kind === "date") {
    const h = attr.histogram;
    const span = h.length ? (h[h.length - 1].to - h[0].from) / (attr.bq_type === "DATE" ? 1 : 86400) : 0;
    return formatDate(boundToDate(attr, n), span);
  }
  return formatNumber(n);
}

export function formatValue(v: unknown): string {
  if (v === null || v === undefined) return "(missing)";
  if (typeof v === "number") return formatNumber(v);
  if (typeof v === "boolean") return v ? "true" : "false";
  const s = String(v);
  // ISO dates and timestamps from the API.
  if (/^\d{4}-\d{2}-\d{2}([T ]\d{2}:\d{2}(:\d{2})?)?/.test(s)) return s.replace("T", " ").replace(/(\+00:00|Z)$/, "").slice(0, 19);
  return s;
}

export function refinementLabel(r: Refinement, attr?: Attribute): string {
  if (r.op === "null") return "is missing";
  if (r.op === "not_null") return "is present";
  if (r.op === "range" && (r.lo === null || r.lo === undefined || r.hi === null || r.hi === undefined)) {
    // One-sided ranges, from the Refine By range form.
    const f = (n: number) => (attr?.kind === "date" ? formatDate(boundToDate(attr, n), 0) : attr ? formatBound(attr, n) : formatNumber(n));
    if (r.lo !== null && r.lo !== undefined) return attr?.kind === "date" ? `from ${f(r.lo)}` : `≥ ${f(r.lo)}`;
    if (r.hi !== null && r.hi !== undefined) {
      if (attr?.kind === "date") return r.inclusive ? `up to ${f(r.hi)}` : `before ${f(r.hi)}`;
      return `${r.inclusive ? "≤" : "<"} ${f(r.hi)}`;
    }
    return "any value";
  }
  if (r.op === "range" && attr?.kind === "date" && r.lo !== null && r.lo !== undefined && r.hi !== null && r.hi !== undefined) {
    // A range of one whole month or year (from a chart click) reads as that period.
    const days = (r.hi - r.lo) / (attr.bq_type === "DATE" ? 1 : 86400);
    const start = boundToDate(attr, r.lo);
    if (days >= 28 && days <= 31 && start.getUTCDate() === 1) return formatDate(start, 91);
    if (days >= 365 && days <= 366 && start.getUTCMonth() === 0 && start.getUTCDate() === 1) return formatDate(start, 3 * 365 + 1);
    if (days === 1) return formatDate(start, 0);
    return `${formatDate(start, days)} – ${formatDate(boundToDate(attr, r.hi), days)}`;
  }
  if (r.op === "range") {
    const f = (n: number | null | undefined) => (n === null || n === undefined ? "" : attr ? formatBound(attr, n) : formatNumber(n));
    return `${f(r.lo)} – ${f(r.hi)}`;
  }
  if (r.op === "linked") return `linked to ${(r.link_refinements ?? []).length} refinements on ${r.link_attribute}`;
  if (r.op === "contains") return `contains ${(r.values ?? []).map((v) => `"${v}"`).join(" or ")}`;
  return (r.values ?? []).map(formatValue).join(", ");
}

export const KIND_LABELS: Record<string, string> = {
  number: "Number",
  date: "Date",
  string: "String",
  boolean: "Boolean",
  geo: "Geography",
  text: "Text",
  list: "List",
  record: "Record",
  other: "Other",
};

export function percent(n: number, d: number): string {
  if (!d) return "0%";
  const p = (n / d) * 100;
  return p > 0 && p < 1 ? "<1%" : `${Math.round(p)}%`;
}
