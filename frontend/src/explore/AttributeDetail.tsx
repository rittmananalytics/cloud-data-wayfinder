import { useLayoutEffect, useRef, useState } from "react";
import { Attribute, Refinement } from "../api";
import Icon from "../components/Icon";
import { AttributeChart, TileActions } from "./AttributeTile";
import { formatBound, formatNumber, formatValue, KIND_LABELS, percent } from "./format";
import { BoxPlot } from "./MiniCharts";

interface Props extends TileActions {
  attr: Attribute;
  base?: Attribute;
  refinement?: Refinement;
  favourite: boolean;
  hidden: boolean;
  inScratchpad: boolean;
  canRelate: boolean;
  onClose: () => void;
}

function quartileLabel(attr: Attribute, v: unknown): string {
  if (v === null || v === undefined) return "";
  return formatValue(v);
}

export function statRows(attr: Attribute): [string, string][] {
  const valid = attr.rows - attr.nulls;
  const q = attr.quartiles ?? [];
  const rows: [string, string][] = [
    ["Valid", `${valid.toLocaleString()} (${percent(valid, attr.rows)})`],
    ["Missing", `${attr.nulls.toLocaleString()} (${percent(attr.nulls, attr.rows)})`],
  ];
  if (attr.anomalies !== null && attr.anomalies !== undefined) {
    rows.push(["Anomalies", `${attr.anomalies.toLocaleString()} (values that are not a ${attr.semantic_type})`]);
  }
  if (attr.distinct !== null) rows.push(["Unique values", attr.distinct.toLocaleString()]);
  if (attr.top_values.length) {
    const m = attr.top_values[0];
    rows.push(["Mode", `${formatValue(m.value)} (${m.count.toLocaleString()})`]);
  }
  if (attr.mean !== null && attr.mean !== undefined) rows.push(["Mean", formatNumber(attr.mean)]);
  if (q.length === 5) {
    rows.push(["Minimum", quartileLabel(attr, q[0])], ["Lower quartile", quartileLabel(attr, q[1])],
      ["Median", quartileLabel(attr, q[2])], ["Upper quartile", quartileLabel(attr, q[3])],
      ["Maximum", quartileLabel(attr, q[4])]);
  } else if (attr.min !== null && attr.min !== undefined) {
    rows.push(["Minimum", formatValue(attr.min)], ["Maximum", formatValue(attr.max)]);
  }
  rows.push(["Information potential", `${Math.round(attr.information_potential * 100)}%`]);
  return rows;
}

export default function AttributeDetail(p: Props) {
  const { attr } = p;
  const [tab, setTab] = useState<"overview" | "details">("overview");
  const [box, setBox] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(600);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(Math.max(240, Math.min(720, el.clientWidth - 8))));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const canBox = attr.kind === "number" && !attr.points?.length && (attr.quartiles?.length ?? 0) === 5;
  return (
    <div className="detail">
      <div className="detail-head">
        <div>
          <h3>{attr.name}</h3>
          <span className="muted small">
            {KIND_LABELS[attr.kind] ?? attr.kind} · {attr.bq_type}
            {attr.paired_with ? ` · mapped with ${attr.paired_with}` : ""}
          </span>
        </div>
        <div className="detail-tabs">
          <button className={tab === "overview" ? "active" : ""} onClick={() => setTab("overview")}>Overview</button>
          <button className={tab === "details" ? "active" : ""} onClick={() => setTab("details")}>Details</button>
        </div>
        <button className="icon-btn" onClick={p.onClose} title="Close"><Icon name="close" /></button>
      </div>
      <div className="detail-body">
        <div className="detail-main" ref={ref}>
          {tab === "overview" ? (
            <>
              {canBox && (
                <div className="segmented small">
                  <button className={!box ? "active" : ""} onClick={() => setBox(false)}>Histogram</button>
                  <button className={box ? "active" : ""} onClick={() => setBox(true)}>Box plot</button>
                </div>
              )}
              {box && canBox ? (
                <BoxPlot attr={attr} width={width} height={120} />
              ) : (
                <AttributeChart
                  attr={attr}
                  base={p.base}
                  refinement={p.refinement}
                  width={width}
                  height={180}
                  limit={12}
                  onPickValue={p.onPickValue}
                  onPickRange={p.onPickRange}
                />
              )}
              <p className="muted small">
                {attr.points?.length
                  ? "Point size shows the number of records at each location."
                  : attr.kind === "number" || attr.kind === "date"
                  ? "Click a bar to refine to that range. Shift-click to widen the range."
                  : "Click a value to refine to it. Click more values to include them too."}
              </p>
            </>
          ) : (
            <table className="value-table">
              <thead>
                <tr><th>{attr.kind === "number" || attr.kind === "date" ? "Range" : "Value"}</th><th>Records</th><th>Share</th></tr>
              </thead>
              <tbody>
                {(attr.kind === "number" || attr.kind === "date") && attr.histogram.length
                  ? attr.histogram.map((b, i) => (
                    <tr key={i}>
                      <td>{formatBound(attr, b.from)} – {formatBound(attr, b.to)}</td>
                      <td>{b.count.toLocaleString()}</td>
                      <td>{percent(b.count, attr.rows - attr.nulls)}</td>
                    </tr>
                  ))
                  : (attr.terms ?? attr.top_values).map((v) => (
                    <tr key={String(v.value)}>
                      <td>{formatValue(v.value)}</td>
                      <td>{v.count.toLocaleString()}</td>
                      <td>{percent(v.count, attr.rows - attr.nulls)}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          )}
        </div>
        <div className="detail-side">
          <table className="stats-table">
            <tbody>
              {statRows(attr).map(([k, v]) => (
                <tr key={k}><th>{k}</th><td>{v}</td></tr>
              ))}
            </tbody>
          </table>
          <div className="detail-actions">
            <button className="btn small" onClick={p.onScratchpad} disabled={p.inScratchpad}>
              <Icon name="chart" size={14} /> {p.inScratchpad ? "In scratchpad" : "Add to scratchpad"}
            </button>
            <button className="btn small" onClick={p.onFavourite}>
              <Icon name="star" size={14} /> {p.favourite ? "Unfavourite" : "Favourite"}
            </button>
            <button className="btn small" onClick={p.onRelate} disabled={!p.canRelate}
              title={p.canRelate ? undefined : "Too many distinct values to sort by relationship"}>
              <Icon name="relate" size={14} /> Sort by relationship
            </button>
            <button className="btn small" onClick={p.onHide}>
              <Icon name={p.hidden ? "view" : "hide"} size={14} /> {p.hidden ? "Show" : "Hide"}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
