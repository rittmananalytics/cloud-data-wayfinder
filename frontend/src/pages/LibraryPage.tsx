import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, Dataset, SearchResult } from "../api";
import Icon from "../components/Icon";
import { PageHead, Seg } from "../components/ui";
import DatasetCards from "../library/DatasetCards";
import DatasetPanel from "../library/DatasetPanel";
import LibraryFilters, { FILTER_KEYS, Filters, SortMenu } from "../library/filters";
import RowsPreview from "../library/RowsPreview";
import RecentWork from "../library/RecentWork";

type View = "home" | "all";
type Group = "recent" | "popular";
const GROUPS: { id: Group; title: string }[] = [{ id: "recent", title: "Recently viewed" }, { id: "popular", title: "Most popular" }];
const GROUP_SIZE = 8;
const TYPING_DELAY_MS = 200;

export default function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const filters: Filters = useMemo(() => Object.fromEntries(
    FILTER_KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)), [params]);
  const selected = params.get("ds");

  const [result, setResult] = useState<SearchResult | null>(null);
  const [lists, setLists] = useState<Record<Group, Dataset[]> | null>(null);
  // A data set can be in both groups; its details open in the one where it was chosen.
  const [chosenIn, setChosenIn] = useState<Group>("recent");
  const [error, setError] = useState("");
  const [text, setText] = useState(filters.q ?? "");
  const [picked, setPicked] = useState<Set<string> | null>(null);
  const [previewing, setPreviewing] = useState<Dataset | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [removing, setRemoving] = useState(false);

  const filterKey = JSON.stringify(filters);
  const load = useCallback(() => {
    let live = true;
    api.search(JSON.parse(filterKey)).then((r) => { if (live) { setResult(r); setError(""); } }).catch((e) => live && setError(String(e.message ?? e)));
    return () => { live = false; };
  }, [filterKey]);
  useEffect(load, [load]);

  // Opening a data set changes both groups, so read them again each time they are shown.
  const wantsAll = params.get("view") === "all";
  useEffect(() => {
    if (!wantsAll) api.catalogHome().then(setLists).catch((e) => { setLists({ recent: [], popular: [] }); setError(String(e.message ?? e)); });
  }, [wantsAll]);

  const update = useCallback((patch: Filters, replace = false) => {
    setParams((old) => {
      const next = new URLSearchParams(old);
      Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
      return next;
    }, { replace });
  }, [setParams]);

  useEffect(() => setText(filters.q ?? ""), [filters.q]);
  useEffect(() => {
    if (text.trim() === (filters.q ?? "")) return;
    const t = window.setTimeout(() => update({ q: text.trim(), ds: "" }, true), TYPING_DELAY_MS);
    return () => window.clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [text]);

  // Follow data sets that are still being profiled.
  useEffect(() => {
    if (!result?.items.some((d) => d.status !== "ready" && d.status !== "error")) return;
    const t = window.setTimeout(load, 3000);
    return () => window.clearTimeout(t);
  }, [result, load]);

  const items = useMemo(() => result?.items ?? [], [result]);
  const filtered = Object.keys(filters).some((k) => k !== "sort");
  // A filter searches every data set, and a link can open one that is in neither group.
  const listed = (g: Group) => !!lists?.[g].slice(0, GROUP_SIZE).some((d) => d.id === selected);
  const view: View = wantsAll || filtered || (!!selected && !!lists && !listed("recent") && !listed("popular")) ? "all" : "home";
  // The groups keep their own order, with each data set as it is now.
  const groups = useMemo(() => {
    const now = new Map(items.map((d) => [d.id, d]));
    return GROUPS.map((g) => ({
      ...g,
      items: (lists?.[g.id] ?? []).slice(0, GROUP_SIZE).filter((d) => now.has(d.id))
        .map((d) => ({ ...now.get(d.id)!, popularity: d.popularity, viewers: d.viewers })),
    })).filter((g) => g.items.length > 0);
  }, [items, lists]);
  const openGroup = groups.find((g) => g.id === chosenIn && g.items.some((d) => d.id === selected)) ?? groups.find((g) => g.items.some((d) => d.id === selected));
  const allPicked = !!picked && items.every((d) => picked.has(d.id));
  const select = (id: string) => update({ ds: id });

  function pick(id: string) {
    setConfirming(false);
    setPicked((old) => {
      const next = new Set(old);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }
  function stopPicking() { setPicked(null); setConfirming(false); }

  function show(v: View) {
    stopPicking();
    if (v === "all") update({ view: "all", ds: "" });
    else update({ ...Object.fromEntries(FILTER_KEYS.map((k) => [k, ""])), view: "", ds: "" });
  }

  function cards(label: string, list: Dataset[], open: string | null, group?: Group) {
    const at = list.findIndex((d) => d.id === open);
    const choose = (id: string) => { if (group) setChosenIn(group); select(id); };
    return (
      <DatasetCards label={label} items={list} selected={open} onPreview={setPreviewing}
        onSelect={(id) => (id === open ? update({ ds: "" }) : choose(id))} picked={picked ?? undefined} onPick={pick}
        details={open && (
          <DatasetPanel id={open} onClose={() => update({ ds: "" })} onChanged={load}
            onPrev={at > 0 ? () => choose(list[at - 1].id) : undefined}
            onNext={at >= 0 && at < list.length - 1 ? () => choose(list[at + 1].id) : undefined} />
        )} />
    );
  }

  async function removePicked() {
    if (!picked) return;
    setRemoving(true);
    try {
      await api.removeMany([...picked]);
      stopPicking();
      load();
    } catch (e) {
      setError(String((e as Error).message ?? e));
    } finally {
      setRemoving(false);
    }
  }

  return (
    <>
      <PageHead title="Library" sub={result ? `${result.total} data ${result.total === 1 ? "set" : "sets"}` : ""} below={
        <div className="filter-row">
          <label className="field-box library-filter">
            <Icon name="search" size={15} />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by name, column or tag" aria-label="Filter the Library" />
          </label>
          <LibraryFilters facets={result?.facets ?? {}} filters={filters} onChange={(p) => update({ ...p, ds: "" })} />
          <span className="spacer" />
          {view === "all" && <SortMenu value={filters.sort ?? "name"} onChange={(s) => update({ sort: s === "name" ? "" : s })} />}
          <Seg<View> label="Show" value={view} onChange={show} items={[{ id: "home", label: "Recent and popular" }, { id: "all", label: "All" }]} />
        </div>
      }>
        {!picked && items.length > 0 && <button type="button" className="btn" onClick={() => { update({ ds: "", view: "all" }); setPicked(new Set()); }}><Icon name="check" size={16} />Select</button>}
        <Link className="btn primary" to="/add"><Icon name="plus" size={16} />Add data</Link>
      </PageHead>
      <div className="page-body">
        {error && <p className="error" role="alert">{error}</p>}
        {picked && (
          <div className="pick-bar panel" role="toolbar" aria-label="Selected data sets">
            <span aria-live="polite">{confirming
              ? `Remove ${picked.size} data ${picked.size === 1 ? "set" : "sets"} from the Library? Source tables and files are not changed. Tables made from uploaded files are deleted.`
              : `${picked.size} selected`}</span>
            <span className="spacer" />
            {confirming ? (
              <>
                <button type="button" className="btn danger" disabled={removing} onClick={removePicked}>{removing ? "Removing…" : "Yes, remove"}</button>
                <button type="button" className="btn" onClick={() => setConfirming(false)}>Keep</button>
              </>
            ) : (
              <>
                <button type="button" className="btn" onClick={() => setPicked(allPicked ? new Set() : new Set(items.map((d) => d.id)))}>{allPicked ? "Clear" : `Select all ${items.length}`}</button>
                <button type="button" className="btn danger" disabled={picked.size === 0} onClick={() => setConfirming(true)}>Remove from the Library</button>
                <button type="button" className="btn" onClick={stopPicking}>Done</button>
              </>
            )}
          </div>
        )}
        {view === "home" && <RecentWork />}
        {result && items.length === 0 && (
          <div className="empty panel">
            {filtered ? <p>No data sets match these filters.</p>
              : <>
                <p>There are no data sets yet. Add a BigQuery table, files from Cloud Storage or a file from your computer.</p>
                <Link className="btn primary" to="/add">Add your first data set</Link>
              </>}
          </div>
        )}
        {items.length > 0 && (view === "all" || (lists && groups.length === 0)) && cards("Data sets", items, selected)}
        {view === "home" && groups.map((g) => (
          <section key={g.id} aria-labelledby={`library-${g.id}`}>
            <h2 className="section-title" id={`library-${g.id}`}>{g.title}</h2>
            {cards(g.title, g.items, g === openGroup ? selected : null, g.id)}
          </section>
        ))}
      </div>
      {previewing && <RowsPreview ds={previewing} onClose={() => setPreviewing(null)} />}
    </>
  );
}
