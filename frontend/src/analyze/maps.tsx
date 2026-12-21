import { geoAlbersUsa, geoMercator, geoNaturalEarth1, geoPath, GeoProjection } from "d3-geo";
import type { Feature, FeatureCollection, Geometry } from "geojson";
import { useEffect, useMemo, useState } from "react";
import { formatNumber } from "./format";
import { useTooltip } from "./MiniCharts";

// Region boundaries are bundled (Natural Earth, public domain) and loaded on first use.
interface RegionProps {
  id: string;
  name: string;
  keys: string[];
}
type Regions = FeatureCollection<Geometry, RegionProps>;
export type RegionSet = "world" | "uk-nations" | "us-states";

const LOADERS: Record<RegionSet, () => Promise<{ default: unknown }>> = {
  world: () => import("./geo/world.json"),
  "uk-nations": () => import("./geo/uk-nations.json"),
  "us-states": () => import("./geo/us-states.json"),
};
const SET_LABELS: Record<RegionSet, string> = { world: "countries", "uk-nations": "UK nations", "us-states": "US states" };
const cache: Partial<Record<RegionSet, Promise<Regions>>> = {};

export function loadRegions(set: RegionSet): Promise<Regions> {
  cache[set] ??= LOADERS[set]().then((m) => m.default as Regions);
  return cache[set]!;
}

function norm(v: unknown): string {
  return String(v)
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, " ")
    .replace(/\bthe\b/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export interface RegionMatch {
  set: RegionSet;
  regions: Regions;
  // Region id -> summed value and the data values that matched it.
  byRegion: Map<string, { value: number; sources: string[] }>;
  unmatched: number;
  share: number;
}

// A map is shown when most of the data matches one region set, and at least this many regions match.
const MIN_SHARE = 0.6;
const MIN_REGIONS = 3;

export function matchRegions(values: { value: unknown; count: number }[], set: RegionSet, regions: Regions): RegionMatch {
  const index = new Map<string, string>();
  for (const f of regions.features) for (const k of f.properties.keys) if (!index.has(k)) index.set(k, f.properties.id);
  const byRegion = new Map<string, { value: number; sources: string[] }>();
  let total = 0;
  let matched = 0;
  for (const v of values) {
    total += Math.abs(v.count);
    const id = index.get(norm(v.value));
    if (!id) continue;
    matched += Math.abs(v.count);
    const cur = byRegion.get(id) ?? { value: 0, sources: [] };
    cur.value += v.count;
    cur.sources.push(String(v.value));
    byRegion.set(id, cur);
  }
  return { set, regions, byRegion, unmatched: total - matched, share: total ? matched / total : 0 };
}

/** Best region set for a list of values, or null when the values are not place names we can map. */
export function useRegionMatch(values: { value: unknown; count: number }[] | undefined): RegionMatch | null {
  const [match, setMatch] = useState<RegionMatch | null>(null);
  const key = values ? values.map((v) => `${v.value}:${v.count}`).join("|") : "";
  useEffect(() => {
    if (!values || values.length < MIN_REGIONS) { setMatch(null); return; }
    let live = true;
    const sets: RegionSet[] = ["uk-nations", "us-states", "world"];
    Promise.all(sets.map((s) => loadRegions(s).then((r) => matchRegions(values, s, r)))).then((all) => {
      if (!live) return;
      const ok = all.filter((m) => m.share >= MIN_SHARE && m.byRegion.size >= Math.min(MIN_REGIONS, values.length));
      // Prefer the set that matches the most data; on a tie the more detailed set comes first.
      ok.sort((a, b) => b.share - a.share);
      setMatch(ok[0] ?? null);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return match;
}

// Sequential ramp, one hue light to dark (brand indigo).
const RAMP = ["#DEE1F2", "#B3B9E1", "#8089CE", "#5560C0", "#2C368F"];
const NO_DATA = "#eef0f4";
const LAND = "#e9ecf1";
const BORDER = "#ffffff";

function classBreaks(values: number[]): number[] {
  const v = [...values].sort((a, b) => a - b);
  if (!v.length) return [];
  const breaks: number[] = [];
  for (let i = 1; i < RAMP.length; i++) breaks.push(v[Math.min(v.length - 1, Math.floor((i * v.length) / RAMP.length))]);
  return [...new Set(breaks)];
}

function colourFor(value: number, breaks: number[]): string {
  let i = 0;
  while (i < breaks.length && value >= breaks[i]) i++;
  // Spread the used classes over the whole ramp so few classes still run light to dark.
  const steps = breaks.length + 1;
  return RAMP[Math.round((i / Math.max(1, steps - 1)) * (RAMP.length - 1))];
}

function projectionFor(set: RegionSet): GeoProjection {
  if (set === "us-states") return geoAlbersUsa();
  if (set === "uk-nations") return geoMercator();
  return geoNaturalEarth1();
}

interface RegionMapProps {
  match: RegionMatch;
  width: number;
  height: number;
  measure?: string;
  selected?: unknown[];
  onPick?: (sourceValue: string) => void;
  legend?: boolean;
}

/** Filled region map: each matched region is shaded by its value. */
export function RegionMap({ match, width, height, measure = "Number of rows", selected = [], onPick, legend = true }: RegionMapProps) {
  const [tip, show, hide] = useTooltip();
  const legendH = legend ? 22 : 0;
  const mapH = height - legendH;
  const { paths, breaks } = useMemo(() => {
    const projection = projectionFor(match.set);
    // World maps zoom to the matched countries, with a margin, so a European list is not lost on a globe.
    const target: FeatureCollection = match.set === "world"
      ? { type: "FeatureCollection", features: match.regions.features.filter((f) => match.byRegion.has(f.properties.id)) }
      : match.regions;
    projection.fitExtent([[4, 4], [width - 4, mapH - 4]], target.features.length ? target : match.regions);
    if (match.set === "world" && projection.scale() > 900) projection.scale(900);
    const path = geoPath(projection);
    const breaks = classBreaks([...match.byRegion.values()].map((r) => r.value));
    return {
      breaks,
      paths: match.regions.features.map((f: Feature<Geometry, RegionProps>) => ({ f, d: path(f) ?? "" })),
    };
  }, [match, width, mapH]);
  const sel = new Set(selected.map(String));
  const values = [...match.byRegion.values()].map((r) => r.value);
  const lo = Math.min(...values);
  const hi = Math.max(...values);
  return (
    <div className="region-map">
      <svg width={width} height={mapH} role="img" aria-label={`Map of ${SET_LABELS[match.set]}`}>
        <rect width={width} height={mapH} className="map-bg" />
        {paths.map(({ f, d }) => {
          const r = match.byRegion.get(f.properties.id);
          const picked = r?.sources.some((s) => sel.has(s));
          return (
            <path
              key={f.properties.id}
              d={d}
              fill={r ? colourFor(r.value, breaks) : match.set === "world" ? LAND : NO_DATA}
              stroke={picked ? "#22252B" : BORDER}
              strokeWidth={picked ? 2 : 0.6}
              className={r && onPick ? "pickable" : undefined}
              onClick={() => r && onPick?.(r.sources[0])}
              onMouseMove={(e) => show(e, r ? `${f.properties.name}: ${formatNumber(r.value)}` : `${f.properties.name}: no data`)}
              onMouseLeave={hide}
            />
          );
        })}
      </svg>
      {legend && (
        <div className="map-legend">
          <span>{measure}</span>
          <span>{formatNumber(lo)}</span>
          <span className="ramp">{RAMP.map((c) => <i key={c} style={{ background: c }} />)}</span>
          <span>{formatNumber(hi)}</span>
          {match.unmatched > 0 && <span className="muted">{formatNumber(match.unmatched)} not on map</span>}
        </div>
      )}
      {tip}
    </div>
  );
}

/** Points on a base map of country outlines, sized by count. */
export function PointBaseMap({ points, width, height }: { points: { x: number; y: number; count: number }[]; width: number; height: number }) {
  const [tip, show, hide] = useTooltip();
  const [world, setWorld] = useState<Regions | null>(null);
  useEffect(() => { loadRegions("world").then(setWorld); }, []);
  const { proj, outlines } = useMemo(() => {
    const projection = geoMercator();
    // Pad a single point, or a tight cluster, so the projection has an area to fit.
    const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
    const pad = Math.max(Math.max(...xs) - Math.min(...xs), Math.max(...ys) - Math.min(...ys)) < 0.02 ? 0.25 : 0;
    const coords = points.length ? points.flatMap((p) => (pad ? [[p.x - pad, p.y - pad], [p.x + pad, p.y + pad]] : [[p.x, p.y]])) : [[-10, 35], [30, 60]];
    const bounds: FeatureCollection = {
      type: "FeatureCollection",
      features: [{ type: "Feature", properties: {}, geometry: { type: "MultiPoint", coordinates: coords } }],
    };
    projection.fitExtent([[12, 12], [width - 12, height - 12]], bounds);
    // Do not zoom in past street level for a tight cluster.
    if (projection.scale() > 60000) projection.scale(60000);
    const path = geoPath(projection);
    return { proj: projection, outlines: world ? world.features.map((f) => ({ id: f.properties.id, d: path(f) ?? "" })) : [] };
  }, [points, width, height, world]);
  if (!points.length) return <div className="chart-empty">No locations</div>;
  const maxN = Math.max(...points.map((p) => p.count));
  return (
    <div className="point-map">
      <svg width={width} height={height} role="img" aria-label="Map of locations">
        <defs>
          <clipPath id={`clip-${width}-${height}`}><rect width={width} height={height} /></clipPath>
        </defs>
        <rect width={width} height={height} className="map-sea" />
        <g clipPath={`url(#clip-${width}-${height})`}>
          {outlines.map((o) => <path key={o.id} d={o.d} className="map-land" />)}
          {[...points].sort((a, b) => a.count - b.count).map((p, i) => {
            const xy = proj([p.x, p.y]);
            if (!xy) return null;
            return (
              <circle key={i} cx={xy[0]} cy={xy[1]} r={2 + 5 * Math.sqrt(p.count / maxN)} className="map-point"
                onMouseMove={(e) => show(e, `${p.y.toFixed(2)}, ${p.x.toFixed(2)}: ${p.count.toLocaleString()}`)}
                onMouseLeave={hide} />
            );
          })}
        </g>
      </svg>
      {tip}
    </div>
  );
}

/** Names of columns whose values can be drawn as a region map. */
export function useMappableNames(attrs: { name: string; kind: string; values?: { value: unknown; count: number }[] }[]): Set<string> {
  const [names, setNames] = useState<Set<string>>(new Set());
  const key = attrs.map((a) => `${a.name}:${a.values?.length ?? 0}`).join("|");
  useEffect(() => {
    let live = true;
    const sets: RegionSet[] = ["uk-nations", "us-states", "world"];
    Promise.all(sets.map((s) => loadRegions(s).then((r) => [s, r] as const))).then((loaded) => {
      if (!live) return;
      const out = new Set<string>();
      for (const a of attrs) {
        if (a.kind !== "string" || !a.values || a.values.length < MIN_REGIONS) continue;
        if (loaded.some(([s, r]) => {
          const m = matchRegions(a.values!, s, r);
          return m.share >= MIN_SHARE && m.byRegion.size >= MIN_REGIONS;
        })) out.add(a.name);
      }
      setNames(out);
    });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return names;
}

/** Region map for a scratchpad result: first column is the place, the chosen measure shades it. */
export function MapChart({ rows, measure, width, height, selected, onPick }: {
  rows: unknown[][]; measure: string; width: number; height?: number; selected?: unknown[]; onPick?: (value: string) => void;
}) {
  const values = useMemo(() => rows.map((r) => ({ value: r[0], count: Number(r[1]) || 0 })), [rows]);
  const match = useRegionMatch(values);
  if (!match) return <div className="chart-empty">These values do not match a map.</div>;
  const h = Math.min(height ?? 460, Math.round(width * 0.55));
  return <RegionMap match={match} width={width} height={h} measure={measure} selected={selected} onPick={onPick} />;
}
