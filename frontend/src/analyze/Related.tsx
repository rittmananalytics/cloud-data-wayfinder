import { useEffect, useState } from "react";
import { api, Attribute, ChartResult, ChartSpec, Refinement } from "../api";
import { capital, measureText } from "./charts";
import { canRelate } from "./describe";
import { formatDate, formatNumber, formatValue } from "./format";
import { SINGLE } from "./palette";

const SHOWN = 3;
const LEAST = 0.02;
/** A label for one group: dates by month or day, numbers without trailing zeros. */
function groupLabel(v: unknown, kind: string): string {
  const s = String(v);
  if (kind === "date") return formatDate(new Date(/^\d{4}-\d{2}-\d{2}$/.test(s) ? `${s}T00:00:00Z` : s), 91);
  return kind === "number" && s.trim() !== "" && isFinite(Number(s)) ? formatNumber(Number(s)) : formatValue(v);
}
const ROWS = 5;

/** The query that shows how `other` and `target` move together, and what it draws. */
function comparison(target: Attribute, other: Attribute): { spec: ChartSpec; note: string; share?: string } | null {
  const by = (group: Attribute, number: Attribute) => ({
    spec: { type: "grouped", dimensions: [{ attribute: group.name }], measures: [{ agg: "avg", attribute: number.name }] },
    note: capital(measureText({ agg: "avg", attribute: number.name })),
  });
  if (target.kind === "number") return by(other, target);
  if (other.kind === "number") return by(target, other);
  if (target.kind === "date") return null;
  const top = target.top_values[0]?.value;
  if (top === undefined || other.kind === "date") return null;
  return {
    spec: { type: "grouped", dimensions: [{ attribute: other.name }, { attribute: target.name }], measures: [{ agg: "count" }] },
    note: `Share with ${formatValue(top)}`, share: String(top),
  };
}

function Compare({ datasetId, target, other, score, refinements, onOpen }: {
  datasetId: string; target: Attribute; other: Attribute; score: number; refinements: Refinement[]; onOpen: (name: string) => void;
}) {
  const [result, setResult] = useState<ChartResult | null>(null);
  const plan = comparison(target, other);
  const key = JSON.stringify([plan?.spec, refinements]);
  useEffect(() => {
    if (!plan) return;
    let live = true;
    api.chart(datasetId, plan.spec, refinements).then((r) => live && setResult(r)).catch(() => undefined);
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, key]);

  const group = target.kind === "number" ? other : target;
  let rows: { name: string; value: number }[] = [];
  if (result && plan?.share) {
    const all = new Map<string, number>(), hit = new Map<string, number>();
    result.rows.forEach((r) => {
      const k = formatValue(r[0]);
      all.set(k, (all.get(k) ?? 0) + Number(r[2]));
      if (String(r[1]) === plan.share) hit.set(k, Number(r[2]));
    });
    rows = [...all].sort((a, b) => b[1] - a[1]).slice(0, ROWS).map(([name, n]) => ({ name, value: Math.round((100 * (hit.get(name) ?? 0)) / n) }));
  } else if (result) {
    rows = result.rows.filter((r) => r[0] !== null && r[1] !== null).map((r) => ({ name: groupLabel(r[0], group.kind), value: Number(r[1]) }));
  }
  const asLine = result?.dimensions?.[0]?.kind !== "value" && !plan?.share;
  const values = rows.map((r) => r.value);
  const [lo, hi] = [Math.min(...values), Math.max(...values)];
  return (
    <div className="related-item">
      <div className="related-head">
        <button type="button" className="link" onClick={() => onOpen(other.name)}>{other.name}</button>
        <span className="muted small">explains {Math.round(score * 100)}%</span>
      </div>
      {rows.length > 0 && (
        <>
          <span className="muted small">{plan?.note}</span>
          {asLine ? (
            <>
              <svg viewBox="0 0 200 72" preserveAspectRatio="none" className="related-line" role="img"
                aria-label={`${plan?.note} by ${result?.dimensions?.[0]?.attribute}: ${formatNumber(values[0])} to ${formatNumber(values[values.length - 1])}`}>
                <polyline fill="none" stroke={SINGLE} strokeWidth={2} vectorEffect="non-scaling-stroke"
                  points={values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 200},${68 - ((v - lo) / (hi - lo || 1)) * 62}`).join(" ")} />
              </svg>
              <div className="related-ends muted small"><span>{rows[0].name}</span><span>{formatNumber(lo)} to {formatNumber(hi)}</span><span>{rows[rows.length - 1].name}</span></div>
            </>
          ) : (
            <ul className="related-bars">
              {[...rows].sort((a, b) => b.value - a.value).slice(0, ROWS).map((r) => (
                <li key={r.name}>
                  <span className="bar-label" title={r.name}>{r.name}</span>
                  <span className="bar-track"><span className="bar-fill" style={{ width: `${Math.max(0, (r.value / (plan?.share ? 100 : hi || 1)) * 100)}%` }} /></span>
                  <span className="num">{formatNumber(r.value)}{plan?.share ? "%" : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
    </div>
  );
}

/** The columns that say most about this one, each with a small comparison. */
export default function Related({ datasetId, attr, attrs, refinements, onOpen }: {
  datasetId: string; attr: Attribute; attrs: Attribute[]; refinements: Refinement[]; onOpen: (name: string) => void;
}) {
  const [scores, setScores] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState("");
  const able = canRelate(attr);
  const key = JSON.stringify(refinements);
  useEffect(() => {
    setScores(null);
    setError("");
    if (!able) return;
    let live = true;
    api.relationships(datasetId, attr.name, refinements).then((s) => live && setScores(s)).catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, attr.name, key, able]);
  if (!able) return null;
  const top = Object.entries(scores ?? {}).filter(([, s]) => s >= LEAST).sort((a, b) => b[1] - a[1]).slice(0, SHOWN);
  return (
    <section className="related-section" aria-label={`What moves with ${attr.name}`}>
      <h3>What moves with {attr.name}</h3>
      {error && <p className="error small">{error}</p>}
      {!scores && !error && <p className="muted small">Comparing columns…</p>}
      {scores && !top.length && <p className="muted small">No other column says much about this one.</p>}
      {top.length > 0 && (
        <div className="related-grid">
          {top.map(([name, score]) => {
            const other = attrs.find((a) => a.name === name);
            return other && <Compare key={name} datasetId={datasetId} target={attr} other={other} score={score} refinements={refinements} onOpen={onOpen} />;
          })}
        </div>
      )}
    </section>
  );
}
