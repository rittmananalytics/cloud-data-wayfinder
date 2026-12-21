import { Attribute, Refinement, TopValue } from "../api";
import { BarList, Histogram } from "./MiniCharts";
import { PointBaseMap, RegionMap, useRegionMatch } from "./maps";

/** A column's distribution at full size: a histogram, a map, or bars for its values. */
export default function ColumnChart({ attr, base, filter, width, onPickValue, onPickRange }: {
  attr: Attribute;
  base?: Attribute;
  filter?: Refinement;
  width: number;
  onPickValue: (v: TopValue) => void;
  onPickRange: (lo: number, hi: number) => void;
}) {
  const regions = useRegionMatch(attr.kind === "string" ? attr.values : undefined);
  const picked = filter?.op === "in" || filter?.op === "contains" ? filter.values : [];
  if (attr.points?.length) return <PointBaseMap points={attr.points} width={width} height={320} />;
  if ((attr.kind === "number" || attr.kind === "date") && attr.histogram.length) {
    return <Histogram attr={attr} base={base?.histogram} width={width} height={230} full selected={filter?.op === "range" ? filter : null} onPick={onPickRange} />;
  }
  const text = attr.kind === "text";
  const values = text ? attr.terms ?? [] : attr.values ?? attr.top_values;
  if (!values.length) return <p className="muted small">Every row is empty or different, so there is no chart.</p>;
  return (
    <>
      {regions && (
        <RegionMap match={regions} width={width} height={260} selected={picked} onPick={(v) => onPickValue({ value: v, count: 0 })} />
      )}
      <BarList values={values} base={base && (text ? base.terms : base.values ?? base.top_values)} total={attr.rows - attr.nulls}
        distinct={text ? values.length : base?.distinct ?? attr.distinct} limit={12} selected={picked} onPick={onPickValue} />
    </>
  );
}
