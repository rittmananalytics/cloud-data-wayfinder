import { useEffect, useMemo, useState } from "react";
import { api, Attribute, ExploreResult, Refinement, TopValue } from "../api";
import Icon from "../components/Icon";
import { MenuItem, Popover } from "../components/ui";
import { replaceFilter, toggleContains, toggleValue } from "../filters/filters";
import ColumnChart from "./ColumnChart";
import { canRelate, keyFigures, kindText, middleHalf, typical } from "./describe";
import { formatBound, formatValue, KIND_LABELS, kindIcon, percent } from "./format";
import { BoxPlot } from "./MiniCharts";
import Related from "./Related";
import Spark from "./Spark";
import { useWidth } from "./useWidth";

type Prefs = ExploreResult["prefs"];
type Sort = "useful" | "name" | "order" | "related";

interface Props {
  datasetId: string;
  /** Columns over the filtered rows, and over all rows. */
  attrs: Attribute[];
  baseAttrs: Attribute[];
  refinements: Refinement[];
  prefs: Prefs;
  selected: string | null;
  onSelect: (name: string | null) => void;
  onFilters: (refinements: Refinement[]) => void;
  onPref: (name: string, pref: { favourite?: boolean; hidden?: boolean }) => void;
  onChart: (name: string) => void;
}

function Filled({ a }: { a: Attribute }) {
  const share = a.rows ? (a.rows - a.nulls) / a.rows : 0;
  return (
    <span className="filled">
      <span className={`filled-track${share < 1 ? " part" : ""}`}><span style={{ width: `${share * 100}%` }} /></span>
      {percent(a.rows - a.nulls, a.rows)}
    </span>
  );
}

function Detail({ datasetId, attr, base, attrs, refinements, prefs, onSelect, onFilters, onPref, onChart }: Omit<Props, "baseAttrs" | "selected"> & { attr: Attribute; base?: Attribute }) {
  const [ref, width] = useWidth(640);
  const [asTable, setAsTable] = useState(false);
  const filter = refinements.find((r) => r.attribute === attr.name);
  const filtered = refinements.length > 0;
  const pref = prefs[attr.name];
  const ranged = (attr.kind === "number" || attr.kind === "date") && attr.histogram.length > 0 && !attr.points?.length;
  const last = attr.histogram[attr.histogram.length - 1];
  const pickValue = (v: TopValue) =>
    onFilters(attr.kind === "text" ? toggleContains(refinements, attr.name, String(v.value)) : toggleValue(refinements, attr.name, v.value));
  const pickRange = (lo: number, hi: number) =>
    onFilters(replaceFilter(refinements, attr.name, { attribute: attr.name, op: "range", lo, hi, inclusive: Math.abs(hi - last.to) < 1e-9 }));
  const values = attr.kind === "text" ? attr.terms ?? [] : attr.values ?? attr.top_values;
  return (
    <section className="panel column-detail" aria-label={`Details of ${attr.name}`} ref={ref}>
      <div className="column-detail-head">
        <h2>{attr.name}</h2>
        <span className="muted">{kindText(attr)}, {attr.bq_type}</span>
        <div className="row-actions">
          <button type="button" className={`btn small${pref?.favourite ? " on" : ""}`} aria-pressed={!!pref?.favourite} onClick={() => onPref(attr.name, { favourite: !pref?.favourite })}>
            <Icon name="star" size={15} />Favourite
          </button>
          <button type="button" className={`btn small${pref?.hidden ? " on" : ""}`} aria-pressed={!!pref?.hidden} onClick={() => onPref(attr.name, { hidden: !pref?.hidden })}>
            <Icon name={pref?.hidden ? "view" : "hide"} size={15} />{pref?.hidden ? "Show" : "Hide"}
          </button>
          <button type="button" className="btn small soft" onClick={() => onChart(attr.name)}><Icon name="chart" size={15} />Make a chart</button>
          <button type="button" className="icon-btn" onClick={() => onSelect(null)} aria-label="Close details"><Icon name="close" size={17} /></button>
        </div>
      </div>
      <div className="stat-row">
        {keyFigures(attr).map(([k, v]) => <div key={k}><span className="muted small">{k}</span><strong title={v}>{v}</strong></div>)}
      </div>
      <div className="column-detail-bar">
        {filtered && !attr.points?.length && (
          <span className="key-row small"><span><i className="key-now" />With the filters</span><span><i className="key-all" />All rows</span></span>
        )}
        <span className="muted small">
          {attr.points?.length ? "Larger points hold more rows."
            : ranged ? "Click a bar, or drag across the bars, to filter to a range." : "Click a value to filter to it. Click more to add them."}
        </span>
        {!attr.points?.length && (
          <button type="button" className="link small" aria-pressed={asTable} onClick={() => setAsTable(!asTable)}>{asTable ? "Show the chart" : "Show as a table"}</button>
        )}
      </div>
      {asTable ? (
        <div className="table-scroll">
          <table className="list plain" aria-label={`Values of ${attr.name}`}>
            <thead><tr><th>{ranged ? "Range" : "Value"}</th><th className="num">Rows</th><th className="num">Share</th></tr></thead>
            <tbody>
              {ranged ? attr.histogram.map((b, i) => (
                <tr key={i}><td>{formatBound(attr, b.from)} to {formatBound(attr, b.to)}</td><td className="num">{b.count.toLocaleString()}</td>
                  <td className="num">{percent(b.count, attr.rows - attr.nulls)}</td></tr>
              )) : values.map((v) => (
                <tr key={String(v.value)}><td>{formatValue(v.value)}</td><td className="num">{v.count.toLocaleString()}</td>
                  <td className="num">{percent(v.count, attr.rows - attr.nulls)}</td></tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="column-chart">
          <ColumnChart attr={attr} base={filtered ? base : undefined} filter={filter} width={width} onPickValue={pickValue} onPickRange={pickRange} />
          {ranged && attr.kind === "number" && (
            <div className="middle-half"><BoxPlot attr={attr} width={width} left={46} /><span className="muted small">{middleHalf(attr)}</span></div>
          )}
        </div>
      )}
      <Related datasetId={datasetId} attr={attr} attrs={attrs} refinements={refinements} onOpen={onSelect} />
    </section>
  );
}

export default function Columns(p: Props) {
  const { datasetId, attrs, baseAttrs, refinements, prefs, selected, onSelect } = p;
  const [q, setQ] = useState("");
  const [kind, setKind] = useState("");
  const [favourites, setFavourites] = useState(false);
  const [withHidden, setWithHidden] = useState(false);
  const [sort, setSort] = useState<Sort>("useful");
  const [target, setTarget] = useState("");
  const [scores, setScores] = useState<Record<string, number> | null>(null);
  const [error, setError] = useState("");
  const base = useMemo(() => new Map(baseAttrs.map((a) => [a.name, a])), [baseAttrs]);
  const refKey = JSON.stringify(refinements);

  useEffect(() => {
    setScores(null);
    setError("");
    if (sort !== "related" || !target) return;
    let live = true;
    api.relationships(datasetId, target, refinements).then((s) => live && setScores(s)).catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [datasetId, sort, target, refKey]);

  const kinds = useMemo(() => [...new Set(baseAttrs.map((a) => a.kind))].sort(), [baseAttrs]);
  const hidden = baseAttrs.filter((a) => prefs[a.name]?.hidden).length;
  const shown = useMemo(() => {
    const t = q.trim().toLowerCase();
    const list = attrs.filter((a) => (!favourites || prefs[a.name]?.favourite) && (!kind || a.kind === kind) &&
      (!t || a.name.toLowerCase().includes(t)) && (withHidden || !prefs[a.name]?.hidden));
    if (sort === "name") list.sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "related") {
      const rank = (a: Attribute) => (a.name === target ? 2 : scores?.[a.name] ?? -1);
      list.sort((a, b) => rank(b) - rank(a));
    } else if (sort === "useful") {
      list.sort((a, b) => Number(!!prefs[b.name]?.favourite) - Number(!!prefs[a.name]?.favourite) ||
        b.information_potential - a.information_potential || a.name.localeCompare(b.name));
    }
    return list;
  }, [attrs, q, kind, favourites, withHidden, prefs, sort, scores, target]);

  const open = attrs.find((a) => a.name === selected);
  const sorts: Record<Sort, string> = {
    useful: "Most informative", name: "Name", order: "Order in the table", related: target ? `Related to ${target}` : "Related to a column",
  };
  const search = (
    <label className="field-box column-search">
      <Icon name="search" size={15} />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a column" aria-label="Find a column" />
    </label>
  );

  if (open) {
    return (
      <div className="columns-split">
        <nav className="panel columns-side" aria-label="Columns">
          {search}
          <ul>
            {shown.map((a) => (
              <li key={a.name}>
                <button type="button" className={a.name === open.name ? "active" : ""} aria-current={a.name === open.name || undefined} onClick={() => onSelect(a.name)}>
                  <Icon name={kindIcon(a.kind)} size={15} />
                  <span>{a.name}</span>
                  <Spark attr={a} base={refinements.length ? base.get(a.name) : undefined} width={62} height={22} />
                </button>
              </li>
            ))}
          </ul>
          <button type="button" className="link small" onClick={() => onSelect(null)}>See all {attrs.length} as a table</button>
        </nav>
        <Detail key={open.name} {...p} attr={open} base={base.get(open.name)} />
      </div>
    );
  }

  return (
    <>
      <div className="filter-row">
        {search}
        <Popover className="btn drop" role="menu" button={<><span className="drop-text">{kind ? KIND_LABELS[kind] ?? kind : "All types"}</span><Icon name="chevron" size={14} /></>} label="Type">
          {["", ...kinds].map((k) => (
            <MenuItem key={k} icon={k ? kindIcon(k) : undefined} onClick={() => setKind(k)} end={k === kind ? <Icon name="check" size={15} /> : undefined}>
              {k ? KIND_LABELS[k] ?? k : "All types"}
            </MenuItem>
          ))}
        </Popover>
        <button type="button" className={`btn${favourites ? " on" : ""}`} aria-pressed={favourites} onClick={() => setFavourites(!favourites)}><Icon name="star" size={15} />Favourites</button>
        <button type="button" className={`btn${withHidden ? " on" : ""}`} aria-pressed={withHidden} disabled={!hidden && !withHidden} onClick={() => setWithHidden(!withHidden)}>
          <Icon name="hide" size={15} />Hidden{hidden ? ` (${hidden})` : ""}
        </button>
        <span className="spacer" />
        <span className="muted small">Sort by</span>
        <Popover className="btn drop" role="menu" align="right" button={<><span className="drop-text">{sorts[sort]}</span><Icon name="chevron" size={14} /></>} label="Sort by">
          {(["useful", "name", "order"] as Sort[]).map((s) => (
            <MenuItem key={s} onClick={() => setSort(s)} end={s === sort ? <Icon name="check" size={15} /> : undefined}>{sorts[s]}</MenuItem>
          ))}
          <hr className="menu-sep" />
          <div className="menu-title">Related to</div>
          {baseAttrs.filter(canRelate).map((a) => (
            <MenuItem key={a.name} icon={kindIcon(a.kind)} onClick={() => { setTarget(a.name); setSort("related"); }}
              end={sort === "related" && target === a.name ? <Icon name="check" size={15} /> : undefined}>{a.name}</MenuItem>
          ))}
        </Popover>
      </div>
      {error && <p className="error small">{error}</p>}
      <div className="panel table-panel">
        <table className="list columns-table" aria-label="Columns">
          <thead>
            <tr>
              <th>Column</th><th>Type</th><th>Distribution</th><th>Filled</th><th className="num">Different values</th><th>Typical</th>
              {sort === "related" && <th className="num">Explains {target}</th>}
              <th aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {shown.map((a) => {
              const pref = prefs[a.name];
              const score = scores?.[a.name];
              return (
                <tr key={a.name} className={`clickable${pref?.hidden ? " dim" : ""}`} onClick={() => onSelect(a.name)}>
                  <td><button type="button" className="column-cell" onClick={(e) => { e.stopPropagation(); onSelect(a.name); }}>
                    <Icon name={kindIcon(a.kind)} size={16} /><span>{a.name}</span></button></td>
                  <td>{kindText(a)}</td>
                  <td><Spark attr={a} base={refinements.length ? base.get(a.name) : undefined} width={210} height={30} /></td>
                  <td><Filled a={a} /></td>
                  <td className="num">{a.distinct === null ? "" : a.distinct.toLocaleString()}</td>
                  <td className="typical" title={typical(a)}>{typical(a)}</td>
                  {sort === "related" && <td className="num">{a.name === target ? "" : !scores ? "…" : score === undefined ? "Not compared" : `${Math.round(score * 100)}%`}</td>}
                  <td className="row-icons" onClick={(e) => e.stopPropagation()}>
                    <button type="button" className={`icon-btn${pref?.favourite ? " on" : ""}`} aria-pressed={!!pref?.favourite} aria-label={`Favourite ${a.name}`} title="Favourite"
                      onClick={() => p.onPref(a.name, { favourite: !pref?.favourite })}><Icon name="star" size={16} /></button>
                    <button type="button" className="icon-btn" aria-label={`Make a chart of ${a.name}`} title="Make a chart" onClick={() => p.onChart(a.name)}><Icon name="chart" size={16} /></button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {!shown.length && <p className="empty">No columns match. Clear the search or the type to see them again.</p>}
      </div>
    </>
  );
}

