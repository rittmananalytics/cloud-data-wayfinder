import { DimensionInfo, Refinement } from "../api";

/** Refinements on a Discover page, per data set. */
export type PageRefinements = Record<string, Refinement[]>;

const MISSING = "(missing)";

function isMissing(v: unknown) {
  return v === null || v === undefined || v === MISSING;
}

/** Add the value to the attribute's refinement, or take it out if it is there. */
export function toggleValue(refs: Refinement[], attribute: string, value: unknown): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute);
  if (isMissing(value)) {
    return existing?.op === "null" ? others : [...others, { attribute, op: "null" }];
  }
  const v = value as string | number | boolean;
  if (existing?.op === "in") {
    const vals = existing.values ?? [];
    const has = vals.some((x) => String(x) === String(v));
    const next = has ? vals.filter((x) => String(x) !== String(v)) : [...vals, v];
    return next.length ? refs.map((r) => (r === existing ? { ...r, values: next } : r)) : others;
  }
  return [...others, { attribute, op: "in", values: [v] }];
}

/** Same as toggleValue, for words in text (tag clouds). */
export function toggleContains(refs: Refinement[], attribute: string, word: string): Refinement[] {
  const others = refs.filter((r) => r.attribute !== attribute);
  const existing = refs.find((r) => r.attribute === attribute && r.op === "contains");
  const vals = existing?.values ?? [];
  const has = vals.some((x) => String(x) === word);
  const next = has ? vals.filter((x) => String(x) !== word) : [...vals, word];
  return next.length ? [...others, { attribute, op: "contains", values: next }] : others;
}

export function setRefinement(refs: Refinement[], r: Refinement): Refinement[] {
  return [...refs.filter((x) => x.attribute !== r.attribute), r];
}

const DAY = 86400_000;

function addPeriod(d: Date, grain: string): Date {
  const n = new Date(d.getTime());
  if (grain === "DAY") return new Date(d.getTime() + DAY);
  if (grain === "WEEK") return new Date(d.getTime() + 7 * DAY);
  if (grain === "MONTH") n.setUTCMonth(n.getUTCMonth() + 1);
  else if (grain === "QUARTER") n.setUTCMonth(n.getUTCMonth() + 3);
  else n.setUTCFullYear(n.getUTCFullYear() + 1);
  return n;
}

/**
 * The refinement for a clicked chart group: a date period, a number bin, or a value.
 * Date bounds use the same numbers as the backend: days for DATE, seconds otherwise.
 */
export function refinementForGroup(info: DimensionInfo, value: unknown): Refinement | null {
  if (info.kind === "date") {
    if (isMissing(value)) return { attribute: info.attribute, op: "null" };
    const start = new Date(`${String(value).slice(0, 10)}T00:00:00Z`);
    if (isNaN(start.getTime())) return null;
    const end = addPeriod(start, info.grain ?? "MONTH");
    const unit = info.bq_type === "DATE" ? DAY : 1000;
    return { attribute: info.attribute, op: "range", lo: start.getTime() / unit, hi: end.getTime() / unit, inclusive: false };
  }
  if (info.kind === "number") {
    if (isMissing(value)) return { attribute: info.attribute, op: "null" };
    const lo = Number(value);
    const hi = lo + (info.step ?? 1);
    return { attribute: info.attribute, op: "range", lo, hi, inclusive: info.to !== undefined && hi >= info.to - 1e-9 };
  }
  return null;
}

/** Apply a click on a chart mark: one value per chart dimension, undefined where the mark has none. */
export function applyPick(refs: Refinement[], infos: DimensionInfo[], values: unknown[]): Refinement[] {
  let next = refs;
  values.forEach((v, i) => {
    const info = infos[i];
    if (!info || v === undefined) return;
    const range = refinementForGroup(info, v);
    next = range ? setRefinement(next, range) : toggleValue(next, info.attribute, v);
  });
  return next;
}

export function selectedValues(refs: Refinement[], attribute: string): unknown[] {
  const r = refs.find((x) => x.attribute === attribute);
  return r && (r.op === "in" || r.op === "contains") ? r.values ?? [] : [];
}

export function newId(): string {
  return Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
}
