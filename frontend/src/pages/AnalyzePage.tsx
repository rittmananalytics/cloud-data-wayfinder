import { Fragment, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, Attribute, Bucket, DatasetDetail, ExploreResult, Refinement, TopValue } from "../api";
import Icon from "../components/Icon";
import ColumnDetail from "../analyze/ColumnDetail";
import ColumnTile from "../analyze/ColumnTile";
import { formatNumber, formatValue, KIND_LABELS, percent, filterLabel } from "../analyze/format";
import Insights from "../analyze/Insights";
import ChartPanel, { SCRATCHPAD_MAX, ScratchpadState } from "../analyze/ChartPanel";

const TILE_MIN_WIDTH = 264;
const RELATIONSHIP_MAX_DISTINCT = 200;
type Sort = "potential" | "name" | "relationship";

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

const NO_CHART: ScratchpadState = { attributes: [], aggs: {} };

/** Filters and chart from the address as it is now. After a quick second click, the last render can be behind it. */
function latest() {
  const now = new URLSearchParams(window.location.search);
  return {
    refinements: parse<Refinement[]>(now.get("r"), []),
    scratch: parse<ScratchpadState>(now.get("s"), NO_CHART),
  };
}

export default function AnalyzePage() {
  const { id = "" } = useParams();
  const [params, setParams] = useSearchParams();
  const refinements = useMemo(() => parse<Refinement[]>(params.get("r"), []), [params]);
  const scratch = useMemo(() => parse<ScratchpadState>(params.get("s"), NO_CHART), [params]);

  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [base, setBase] = useState<ExploreResult | null>(null);
  const [current, setCurrent] = useState<ExploreResult | null>(null);
  const [prefs, setPrefs] = useState<ExploreResult["prefs"]>({});
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const [favOnly, setFavOnly] = useState(false);
  const [kind, setKind] = useState("");
  const [nameFilter, setNameFilter] = useState("");
  const [showHidden, setShowHidden] = useState(false);
  const [sort, setSort] = useState<Sort>("potential");
  const [relTarget, setRelTarget] = useState<string | null>(null);
  const [scores, setScores] = useState<Record<string, number> | null>(null);
  const [view, setView] = useState<"tiles" | "table">("tiles");
  const [analyze, setAnalyze] = useState(false);
  const [bigquery, setBigquery] = useState(false);
  useEffect(() => {
    api.health().then((h) => setBigquery(h.warehouse !== "local")).catch(() => setBigquery(false));
  }, []);
  const [open, setOpen] = useState<string | null>(null);
  const [columns, setColumns] = useState(4);
  const gridRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    setError("");
    api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e)));
    api.explore(id, [])
      .then((r) => { setBase(r); setPrefs(r.prefs); })
      .catch((e) => setError(String(e.message ?? e)));
  }, [id]);

  const refKey = JSON.stringify(refinements);
  useEffect(() => {
    if (!refinements.length) { setCurrent(null); return; }
    let live = true;
    setLoading(true);
    api.explore(id, refinements)
      .then((r) => live && setCurrent(r))
      .catch((e) => live && setError(String(e.message ?? e)))
      .finally(() => live && setLoading(false));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, refKey]);

  useEffect(() => {
    if (!relTarget) { setScores(null); return; }
    let live = true;
    api.relationships(id, relTarget, refinements)
      .then((s) => live && setScores(s))
      .catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, relTarget, refKey]);

  useLayoutEffect(() => {
    const el = gridRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setColumns(Math.max(1, Math.floor(el.clientWidth / TILE_MIN_WIDTH))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [view, base]);

  const setUrl = useCallback((r: Refinement[], s: ScratchpadState) => {
    const next = new URLSearchParams(params);
    if (r.length) next.set("r", JSON.stringify(r)); else next.delete("r");
    if (s.attributes.length) next.set("s", JSON.stringify(s)); else next.delete("s");
    setParams(next, { replace: false });
  }, [params, setParams]);

  const result = current ?? base;
  const baseByName = useMemo(() => new Map((base?.attributes ?? []).map((a) => [a.name, a])), [base]);

  const visible = useMemo(() => {
    if (!result) return [];
    const q = nameFilter.trim().toLowerCase();
    let list = result.attributes.filter((a) =>
      (!favOnly || prefs[a.name]?.favourite) &&
      (!kind || a.kind === kind) &&
      (!q || a.name.toLowerCase().includes(q)) &&
      (showHidden || !prefs[a.name]?.hidden));
    // Information potential is recomputed for the refined records, so the order follows the refinements.
    const potential = (a: Attribute) => a.information_potential;
    if (sort === "name") list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    else if (sort === "relationship" && scores && relTarget) {
      list = [...list].sort((a, b) =>
        (a.name === relTarget ? -1 : b.name === relTarget ? 1 : 0) || (scores[b.name] ?? -1) - (scores[a.name] ?? -1));
    } else list = [...list].sort((a, b) => potential(b) - potential(a) || a.name.localeCompare(b.name));
    // Favourites first.
    return [...list].sort((a, b) => Number(!!prefs[b.name]?.favourite) - Number(!!prefs[a.name]?.favourite));
  }, [result, favOnly, kind, nameFilter, showHidden, prefs, sort, scores, relTarget]);

  const kinds = useMemo(() => [...new Set((base?.attributes ?? []).map((a) => a.kind))].sort(), [base]);

  if (error && !base) return <div className="page-message error">{error}</div>;
  if (!base || !ds) return <div className="page-message">Loading…</div>;

  function refinementFor(name: string) {
    return refinements.find((r) => r.attribute === name);
  }

  function pickValue(attr: Attribute, v: TopValue) {
    const { refinements, scratch } = latest();
    const value = v.value as string | number | boolean;
    const existing = refinements.find((r) => r.attribute === attr.name);
    let next: Refinement[];
    if (v.value === null) {
      next = [...refinements.filter((r) => r.attribute !== attr.name), { attribute: attr.name, op: "null" }];
    } else if (existing?.op === "in") {
      const vals = existing.values ?? [];
      const has = vals.some((x) => String(x) === String(value));
      const updated = has ? vals.filter((x) => String(x) !== String(value)) : [...vals, value];
      next = refinements
        .map((r) => (r === existing ? { ...r, values: updated } : r))
        .filter((r) => r.op !== "in" || (r.values ?? []).length);
    } else {
      next = [...refinements.filter((r) => r.attribute !== attr.name), { attribute: attr.name, op: "in", values: [value] }];
    }
    setUrl(next, scratch);
  }

  function pickRange(attr: Attribute, b: Bucket, extend: boolean) {
    const { refinements, scratch } = latest();
    const existing = refinements.find((r) => r.attribute === attr.name);
    const last = attr.histogram[attr.histogram.length - 1];
    let lo = b.from;
    let hi = b.to;
    if (extend && existing?.op === "range") {
      lo = Math.min(lo, existing.lo ?? lo);
      hi = Math.max(hi, existing.hi ?? hi);
    }
    const r: Refinement = { attribute: attr.name, op: "range", lo, hi, inclusive: Math.abs(hi - last.to) < 1e-9 };
    setUrl([...refinements.filter((x) => x.attribute !== attr.name), r], scratch);
  }

  async function setPref(name: string, pref: { favourite?: boolean; hidden?: boolean }) {
    const cur = prefs[name] ?? { favourite: false, hidden: false };
    setPrefs({ ...prefs, [name]: { favourite: pref.favourite ?? cur.favourite, hidden: pref.hidden ?? cur.hidden } });
    setPrefs(await api.setPref(id, name, pref));
  }

  // Strings with many distinct values are not used for relationship sorting (matches the backend limit).
  function canRelate(a: Attribute) {
    const d = baseByName.get(a.name)?.distinct ?? a.distinct ?? 0;
    return a.kind === "number" || a.kind === "date" || (d > 1 && d <= RELATIONSHIP_MAX_DISTINCT && a.kind !== "list" && a.kind !== "record" && a.kind !== "geo");
  }

  function relate(name: string) {
    setRelTarget(name);
    setSort("relationship");
  }

  function toggleScratch(name: string) {
    const { refinements, scratch } = latest();
    const has = scratch.attributes.includes(name);
    if (!has && scratch.attributes.length >= SCRATCHPAD_MAX) {
      window.alert(`The chart holds up to ${SCRATCHPAD_MAX} columns.`);
      return;
    }
    const attributes = has ? scratch.attributes.filter((n) => n !== name) : [...scratch.attributes, name];
    setUrl(refinements, { ...scratch, attributes, type: undefined, fixed: undefined });
  }

  function actions(a: Attribute) {
    return {
      onOpen: () => setOpen(open === a.name ? null : a.name),
      onFavourite: () => setPref(a.name, { favourite: !prefs[a.name]?.favourite }),
      onHide: () => setPref(a.name, { hidden: !prefs[a.name]?.hidden }),
      onRelate: () => relate(a.name),
      onScratchpad: () => toggleScratch(a.name),
      onPickValue: (v: TopValue) => pickValue(a, v),
      onPickRange: (b: Bucket, extend: boolean) => pickRange(a, b, extend),
    };
  }

  const openAttr = visible.find((a) => a.name === open) ?? result?.attributes.find((a) => a.name === open);
  const openIndex = visible.findIndex((a) => a.name === open);
  const insertAfter = openIndex < 0 ? -1 : Math.min(visible.length - 1, Math.floor(openIndex / columns) * columns + columns - 1);
  const detail = openAttr ? (
    <ColumnDetail
      key={openAttr.name}
      attr={openAttr}
      base={baseByName.get(openAttr.name)}
      refinement={refinementFor(openAttr.name)}
      favourite={!!prefs[openAttr.name]?.favourite}
      hidden={!!prefs[openAttr.name]?.hidden}
      inScratchpad={scratch.attributes.includes(openAttr.name)}
      canRelate={canRelate(openAttr)}
      onClose={() => setOpen(null)}
      {...actions(openAttr)}
    />
  ) : null;

  const hiddenCount = Object.values(prefs).filter((p) => p.hidden).length;
  return (
    <div className="explore">
      <div className="explore-header">
        <Link to="/" className="back-link"><Icon name="back" size={16} /> Library</Link>
        <h1>{ds.name}</h1>
        <div className="explore-counts">
          <span><strong>{(result?.count ?? 0).toLocaleString()}</strong> of {base.total.toLocaleString()} sampled rows</span>
          {base.num_rows !== null && base.num_rows !== base.total && (
            <span className="muted">({formatNumber(base.num_rows)} in source)</span>
          )}
          <span className="muted">{base.attributes.length} columns</span>
          {loading && <span className="muted">Updating…</span>}
        </div>
        <div className="mode-tabs">
          <span className="active"><Icon name="grid" size={15} /> Analyze</span>
          <Link to={`/datasets/${encodeURIComponent(id)}/wrangle${refinements.length ? `?r=${encodeURIComponent(JSON.stringify(refinements))}` : ""}`} className="mode-tab">
            <Icon name="wrench" size={15} /> Wrangle
          </Link>
        </div>
      </div>

      <div className="refine-bar">
        <span className="refine-label">Filtered by</span>
        {refinements.length === 0 && <span className="muted small">Nothing yet. Click a value or a bar in any tile.</span>}
        {refinements.map((r, i) => (
          <span key={`${r.attribute}${i}`} className="chip refine-chip">
            <strong>{r.attribute}:</strong> {filterLabel(r, baseByName.get(r.attribute))}
            <button onClick={() => setUrl(refinements.filter((_, j) => j !== i), scratch)} aria-label={`Remove filter on ${r.attribute}`}>×</button>
          </span>
        ))}
        {refinements.length > 0 && <button className="link small" onClick={() => setUrl([], scratch)}>Clear all</button>}
        {result && refinements.length > 0 && (
          <span className="muted small refine-share">{percent(result.count, base.total)} of sampled rows</span>
        )}
      </div>

      {error && <div className="page-message error">{error}</div>}

      <ChartPanel
        datasetId={id}
        datasetName={ds.name}
        attrs={result?.attributes ?? []}
        state={scratch}
        refinements={refinements}
        onChange={(s) => setUrl(refinements, s)}
        onLoad={(s, r) => setUrl(r, s)}
      />

      {analyze && (
        <Insights datasetId={id} attributes={base.attributes} refinements={refinements} bigquery={bigquery}
          onClose={() => setAnalyze(false)} />
      )}

      <div className="explore-toolbar">
        <button className={`toggle${analyze ? " on" : ""}`} onClick={() => setAnalyze(!analyze)}>
          <Icon name="chart" size={14} /> Insights
        </button>
        <button className={`toggle${favOnly ? " on" : ""}`} onClick={() => setFavOnly(!favOnly)}>
          <Icon name="star" size={14} /> Favourites
        </button>
        <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Data type">
          <option value="">All data types</option>
          {kinds.map((k) => <option key={k} value={k}>{KIND_LABELS[k] ?? k}</option>)}
        </select>
        <input value={nameFilter} onChange={(e) => setNameFilter(e.target.value)} placeholder="Filter by name" aria-label="Filter by name" />
        <button className={`toggle${showHidden ? " on" : ""}`} onClick={() => setShowHidden(!showHidden)} disabled={!hiddenCount && !showHidden}>
          <Icon name="view" size={14} /> Show hidden{hiddenCount ? ` (${hiddenCount})` : ""}
        </button>
        <label className="sort">
          Sort
          <select
            value={sort}
            onChange={(e) => {
              const v = e.target.value as Sort;
              if (v === "relationship" && !relTarget) return;
              setSort(v);
            }}
          >
            <option value="potential">Information potential</option>
            <option value="name">Name</option>
            <option value="relationship" disabled={!relTarget}>
              {relTarget ? `Relationship to ${relTarget}` : "Relationship (pick a column)"}
            </option>
          </select>
        </label>
        {sort === "relationship" && relTarget && !scores && <span className="muted small">Working out relationships…</span>}
        <div className="view-switch">
          <button className={view === "tiles" ? "active" : ""} onClick={() => setView("tiles")} title="Tiles" aria-label="Tiles"><Icon name="grid" size={16} /></button>
          <button className={view === "table" ? "active" : ""} onClick={() => setView("table")} title="Table" aria-label="Table"><Icon name="list" size={16} /></button>
        </div>
      </div>

      {view === "tiles" ? (
        <div className="tile-grid" ref={gridRef} style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
          {visible.map((a, i) => (
            <Fragment key={a.name}>
              <ColumnTile
                attr={a}
                base={refinements.length ? baseByName.get(a.name) : undefined}
                favourite={!!prefs[a.name]?.favourite}
                hidden={!!prefs[a.name]?.hidden}
                open={open === a.name}
                inScratchpad={scratch.attributes.includes(a.name)}
                score={sort === "relationship" && scores && a.name !== relTarget ? scores[a.name] ?? null : undefined}
                canRelate={canRelate(a)}
                refinement={refinementFor(a.name)}
                {...actions(a)}
              />
              {i === insertAfter && <div className="detail-row" style={{ gridColumn: "1 / -1" }}>{detail}</div>}
            </Fragment>
          ))}
          {!visible.length && <div className="page-message">No columns match the filters.</div>}
        </div>
      ) : (
        <div className="attr-table-wrap">
          {detail && <div className="detail-row">{detail}</div>}
          <table className="attr-table">
            <thead>
              <tr>
                <th />
                <th>Column</th>
                <th>Type</th>
                <th>Unique values</th>
                <th>Present</th>
                <th>Most common</th>
                <th>Min</th>
                <th>Max</th>
                <th>{sort === "relationship" && relTarget ? `Related to ${relTarget}` : "Information potential"}</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((a) => (
                <tr key={a.name} className={open === a.name ? "open" : ""} onClick={() => setOpen(open === a.name ? null : a.name)}>
                  <td>{prefs[a.name]?.favourite ? <Icon name="star" size={13} className="fav-on" /> : null}</td>
                  <td className="attr-name">{a.name}</td>
                  <td>{KIND_LABELS[a.kind] ?? a.kind}</td>
                  <td className="num">{a.distinct?.toLocaleString() ?? ""}</td>
                  <td className="num">{percent(a.rows - a.nulls, a.rows)}</td>
                  <td>{a.top_values[0] ? formatValue(a.top_values[0].value) : ""}</td>
                  <td>{a.min !== null && a.min !== undefined ? formatValue(a.min) : ""}</td>
                  <td>{a.max !== null && a.max !== undefined ? formatValue(a.max) : ""}</td>
                  <td className="num">
                    {sort === "relationship" && scores
                      ? a.name === relTarget ? "" : scores[a.name] === undefined ? "n/a" : `${Math.round(scores[a.name] * 100)}%`
                      : `${Math.round(a.information_potential * 100)}%`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
