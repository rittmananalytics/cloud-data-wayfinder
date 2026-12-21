import { useEffect, useMemo, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { api, DatasetDetail, ExploreResult, Refinement, plural } from "../api";
import ChartTab from "../analyze/ChartTab";
import { ChartState, firstChart, ROWS, toChartState } from "../analyze/charts";
import Columns from "../analyze/Columns";
import Insights from "../analyze/Insights";
import DatasetSwitcher from "../components/DatasetSwitcher";
import Icon from "../components/Icon";
import { PageHead, Seg } from "../components/ui";
import FilterTrail, { useTrail } from "../filters/FilterTrail";
import { filterText } from "../filters/filters";
import { useRecordWork } from "../workspace";

type Tab = "columns" | "chart" | "insights";

function parse<T>(raw: string | null, fallback: T): T {
  if (!raw) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

/** One data set: its columns, a chart, and insights, all under the same filters. */
export default function AnalyzePage() {
  const { id = "" } = useParams();
  // A new data set starts the page again.
  return <Analyze key={id} id={id} />;
}

function Analyze({ id }: { id: string }) {
  const [params, setParams] = useSearchParams();
  const refinements = useMemo(() => parse<Refinement[]>(params.get("r"), []), [params]);
  const tab: Tab = (["columns", "chart", "insights"] as Tab[]).find((t) => t === params.get("tab")) ?? (params.get("s") ? "chart" : "columns");
  const column = params.get("col");

  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [base, setBase] = useState<ExploreResult | null>(null);
  const [current, setCurrent] = useState<ExploreResult | null>(null);
  const [prefs, setPrefs] = useState<ExploreResult["prefs"]>({});
  const [bigquery, setBigquery] = useState(false);
  const [error, setError] = useState("");
  const fail = (e: Error) => setError(String(e.message ?? e));

  useEffect(() => {
    api.health().then((h) => setBigquery(h.warehouse !== "local")).catch(() => setBigquery(false));
    api.detail(id).then(setDs).catch(fail);
    api.explore(id, []).then((r) => { setBase(r); setPrefs(r.prefs); }).catch(fail);
  }, [id]);

  const refKey = JSON.stringify(refinements);
  useEffect(() => {
    setError("");
    if (!refinements.length) { setCurrent(null); return; }
    let live = true;
    api.explore(id, refinements).then((r) => live && setCurrent(r)).catch((e) => live && fail(e));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, refKey]);
  const { trail, loading } = useTrail(`${id}${refKey}`, () => api.trail(id, refinements));

  const columns = useMemo(() => new Map((base?.attributes ?? []).map((a) => [a.name, a])), [base]);
  const rawChart = params.get("s");
  const chart = useMemo<ChartState>(
    () => (rawChart ? toChartState(parse(rawChart, {}), columns) : firstChart(base?.attributes ?? [])), [rawChart, columns, base]);

  const search = params.toString();
  const names = refinements.map((r) => filterText(r, columns.get(r.attribute))).join(", ");
  const doing = { columns: column ?? "", chart: "Chart", insights: "Insights" }[tab];
  useRecordWork(ds && base ? {
    module: "analyze", ref: id, detail: names || doing, path: `/datasets/${encodeURIComponent(id)}/analyze${search ? `?${search}` : ""}`,
  } : null);

  function go(next: { tab?: Tab; refinements?: Refinement[]; column?: string | null; chart?: ChartState }) {
    const p = new URLSearchParams(params);
    const put = (key: string, value: string | null) => (value ? p.set(key, value) : p.delete(key));
    if (next.refinements) put("r", next.refinements.length ? JSON.stringify(next.refinements) : null);
    if (next.column !== undefined) put("col", next.column);
    if (next.chart) put("s", JSON.stringify(next.chart));
    put("tab", (next.tab ?? tab) === "columns" ? null : next.tab ?? tab);
    // The chart is kept in the address on every tab, so name the Columns tab when there is one.
    if ((next.tab ?? tab) === "columns" && p.get("s")) p.set("tab", "columns");
    setParams(p);
  }

  async function setPref(name: string, pref: { favourite?: boolean; hidden?: boolean }) {
    const now = prefs[name] ?? { favourite: false, hidden: false };
    setPrefs({ ...prefs, [name]: { ...now, ...pref } });
    api.setPref(id, name, pref).then(setPrefs).catch(fail);
  }

  function chartOf(name: string) {
    const a = columns.get(name);
    const place = firstChart(base!.attributes).groups;
    const groups = a?.kind === "number" ? place : [{ attribute: name }];
    go({ tab: "chart", chart: { measures: a?.kind === "number" ? [{ agg: "avg", attribute: name }] : [ROWS], groups } });
  }

  if (!base || !ds) return <div className={`page-message${error ? " error" : ""}`}>{error || "Loading…"}</div>;
  const result = refinements.length && current ? current : base;
  const wrangle = `/datasets/${encodeURIComponent(id)}/wrangle${refinements.length ? `?r=${encodeURIComponent(refKey)}` : ""}`;
  const sampled = base.num_rows !== null && base.num_rows !== base.total;

  return (
    <>
      <PageHead title={<DatasetSwitcher id={id} name={ds.name} module="analyze" />}
        sub={sampled ? `A sample of ${plural(base.total, "row")} from ${plural(base.num_rows, "row")}` : undefined}
        below={
          <FilterTrail start={`All ${ds.name}`} attrs={base.attributes} refinements={refinements} trail={trail} loading={loading}
            onChange={(r) => go({ refinements: r })} />
        }>
        <Seg<Tab> label="View" value={tab} onChange={(t) => go({ tab: t })}
          items={[{ id: "columns", label: "Columns" }, { id: "chart", label: "Chart" }, { id: "insights", label: "Insights" }]} />
        <Link className="btn" to={wrangle}><Icon name="route" size={16} />Wrangle</Link>
      </PageHead>
      <div className="page-body">
        {error && <p className="error">{error}</p>}
        {tab === "columns" && (
          <Columns datasetId={id} attrs={result.attributes} baseAttrs={base.attributes} refinements={refinements} prefs={prefs} selected={column}
            onSelect={(name) => go({ column: name })} onFilters={(r) => go({ refinements: r })} onPref={setPref} onChart={chartOf} />
        )}
        {tab === "chart" && (
          <ChartTab datasetId={id} datasetName={ds.name} attrs={base.attributes} state={chart} refinements={refinements}
            onChange={(s, r) => go({ chart: s, refinements: r })} onOpen={(s, r) => go({ chart: s, refinements: r })} />
        )}
        {tab === "insights" && <Insights datasetId={id} attributes={base.attributes} refinements={refinements} bigquery={bigquery} />}
      </div>
    </>
  );
}
