import { Attribute, Bucket, Refinement, TopValue } from "../api";
import Icon from "../components/Icon";
import { KIND_LABELS, percent } from "./format";
import { BarList, Histogram } from "./MiniCharts";
import { PointBaseMap, RegionMap, useRegionMatch } from "./maps";

export interface TileActions {
  onOpen: () => void;
  onFavourite: () => void;
  onHide: () => void;
  onRelate: () => void;
  onScratchpad: () => void;
  onPickValue: (v: TopValue) => void;
  onPickRange: (b: Bucket, extend: boolean) => void;
}

interface Props extends TileActions {
  attr: Attribute;
  base?: Attribute;
  favourite: boolean;
  hidden: boolean;
  open: boolean;
  inScratchpad: boolean;
  score?: number | null;
  canRelate: boolean;
  refinement?: Refinement;
}

export const TILE_CHART_W = 232;

export function AttributeChart({ attr, base, refinement, width, height, limit, onPickValue, onPickRange }: {
  attr: Attribute;
  base?: Attribute;
  refinement?: Refinement;
  width: number;
  height: number;
  limit: number;
  onPickValue?: (v: TopValue) => void;
  onPickRange?: (b: Bucket, extend: boolean) => void;
}) {
  const regions = useRegionMatch(attr.kind === "string" ? attr.values : undefined);
  if (attr.points?.length) return <PointBaseMap points={attr.points} width={width} height={height} />;
  if (regions) {
    return (
      <RegionMap
        match={regions}
        width={width}
        height={height}
        legend={height > 120}
        selected={refinement?.op === "in" ? refinement.values : []}
        onPick={onPickValue ? (v) => onPickValue({ value: v, count: 0 }) : undefined}
      />
    );
  }
  if ((attr.kind === "number" || attr.kind === "date") && attr.histogram.length) {
    return (
      <Histogram
        attr={attr}
        base={base?.histogram}
        width={width}
        height={height}
        selected={refinement?.op === "range" ? refinement : null}
        onPick={onPickRange}
      />
    );
  }
  if (attr.kind === "text" && attr.terms?.length) {
    return <BarList values={attr.terms} total={attr.rows} limit={limit} distinct={attr.terms.length} />;
  }
  if (attr.top_values.length) {
    return (
      <BarList
        values={attr.top_values}
        total={attr.rows - attr.nulls}
        distinct={attr.distinct}
        limit={limit}
        selected={refinement?.op === "in" ? refinement.values : []}
        onPick={onPickValue}
      />
    );
  }
  return <div className="chart-empty">No chart for this type</div>;
}

export default function AttributeTile(p: Props) {
  const { attr } = p;
  const valid = attr.rows - attr.nulls;
  return (
    <div className={`tile${p.open ? " open" : ""}${p.hidden ? " is-hidden" : ""}${p.refinement ? " refined" : ""}`}>
      <div className="tile-head">
        <button className="tile-title" onClick={p.onOpen} title={`${attr.name} (${attr.bq_type})`}>
          {attr.name}
        </button>
        <div className="tile-actions">
          <button className={`icon-btn${p.favourite ? " on" : ""}`} onClick={p.onFavourite} title={p.favourite ? "Remove from favourites" : "Add to favourites"}>
            <Icon name="star" size={15} />
          </button>
          <button className="icon-btn" onClick={p.onRelate} disabled={!p.canRelate}
            title={p.canRelate ? "Sort other attributes by their relationship to this one" : "Too many distinct values to sort by relationship"}>
            <Icon name="relate" size={15} />
          </button>
          <button className="icon-btn" onClick={p.onHide} title={p.hidden ? "Show" : "Hide"}>
            <Icon name={p.hidden ? "view" : "hide"} size={15} />
          </button>
          <button className={`icon-btn${p.inScratchpad ? " on" : ""}`} onClick={p.onScratchpad} title="Add to scratchpad">
            <Icon name="chart" size={15} />
          </button>
        </div>
      </div>
      <div className="tile-meta">
        <span>{KIND_LABELS[attr.kind] ?? attr.kind}{attr.semantic_type && attr.semantic_type !== attr.kind ? ` · ${attr.semantic_type}` : ""}</span>
        <span>
          {attr.distinct !== null ? `${attr.distinct.toLocaleString()} ${attr.distinct === 1 ? "value" : "values"} · ` : ""}
          {percent(valid, attr.rows)} present
        </span>
      </div>
      <div className="tile-chart">
        <AttributeChart
          attr={attr}
          base={p.base}
          refinement={p.refinement}
          width={TILE_CHART_W}
          height={96}
          limit={4}
          onPickValue={p.onPickValue}
          onPickRange={p.onPickRange}
        />
      </div>
      {p.score !== undefined && (
        <div className="tile-score" title="Share of the chosen attribute's variation that this attribute explains">
          <span className="score-track"><span className="score-fill" style={{ width: `${(p.score ?? 0) * 100}%` }} /></span>
          {p.score === null ? "Not compared (too many values)" : `${Math.round(p.score * 100)}% related`}
        </div>
      )}
    </div>
  );
}
