import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, Dataset, SearchResult } from "../api";
import Icon from "../components/Icon";
import { PageHead, Seg } from "../components/ui";
import DatasetPanel from "../library/DatasetPanel";
import DatasetTable from "../library/DatasetTable";
import LibraryFilters, { FILTER_KEYS, Filters } from "../library/filters";
import RowsPreview from "../library/RowsPreview";
import RecentWork from "../library/RecentWork";

type View = "all" | "recent" | "popular";
const TYPING_DELAY_MS = 200;

export default function LibraryPage() {
  const [params, setParams] = useSearchParams();
  const filters: Filters = useMemo(() => Object.fromEntries(
    FILTER_KEYS.map((k) => [k, params.get(k) ?? ""]).filter(([, v]) => v)), [params]);
  const view = (["recent", "popular"].includes(params.get("view") ?? "") ? params.get("view") : "all") as View;
  const selected = params.get("ds");

  const [result, setResult] = useState<SearchResult | null>(null);
  const [lists, setLists] = useState<{ recent: Dataset[]; popular: Dataset[] } | null>(null);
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

  // Views change both lists, so read them again each time one is shown.
  useEffect(() => {
    if (view !== "all") api.catalogHome().then(setLists).catch((e) => setError(String(e.message ?? e)));
  }, [view]);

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

  // Recent and Popular keep their own order; the filters narrow them too.
  const items = useMemo(() => {
    if (!result) return [];
    if (view === "all") return result.items;
    const kept = new Set(result.items.map((d) => d.id));
    return (lists?.[view] ?? []).filter((d) => kept.has(d.id));
  }, [result, lists, view]);

  const filtered = Object.keys(filters).some((k) => k !== "sort");
  const at = items.findIndex((d) => d.id === selected);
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
          <Seg<View> label="Show" value={view} onChange={(v) => update({ view: v === "all" ? "" : v, ds: "" })}
            items={[{ id: "all", label: "All" }, { id: "recent", label: "Recent" }, { id: "popular", label: "Popular" }]} />
        </div>
      }>
        {!picked && items.length > 0 && <button type="button" className="btn" onClick={() => { update({ ds: "" }); setPicked(new Set()); }}><Icon name="check" size={16} />Select</button>}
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
                <button type="button" className="btn danger" disabled={picked.size === 0} onClick={() => setConfirming(true)}>Remove from the Library</button>
                <button type="button" className="btn" onClick={stopPicking}>Done</button>
              </>
            )}
          </div>
        )}
        {view === "all" && !filtered && !selected && !picked && <RecentWork />}
        {result && items.length === 0 && (view === "all" || lists) && (
          <div className="empty panel">
            {filtered ? <p>No data sets match these filters.</p>
              : view === "recent" ? <p>Data sets you open are listed here.</p>
                : <>
                  <p>There are no data sets yet. Add a BigQuery table, files from Cloud Storage or a file from your computer.</p>
                  <Link className="btn primary" to="/add">Add your first data set</Link>
                </>}
          </div>
        )}
        {items.length > 0 && (
          <div className={`library${selected ? " with-panel" : ""}`}>
            <DatasetTable label="Data sets" items={items} compact={!!selected} selected={selected} onPreview={setPreviewing}
              onSelect={(id) => (id === selected ? update({ ds: "" }) : select(id))}
              sort={view === "all" ? filters.sort ?? "name" : undefined} onSort={view === "all" ? (s) => update({ sort: s === "name" ? "" : s }) : undefined}
              picked={picked ?? undefined} onPick={pick}
              onPickAll={() => { setConfirming(false); setPicked(items.every((d) => picked?.has(d.id)) ? new Set() : new Set(items.map((d) => d.id))); }} />
            {selected && (
              <DatasetPanel id={selected} onClose={() => update({ ds: "" })} onChanged={load}
                onPrev={at > 0 ? () => select(items[at - 1].id) : undefined}
                onNext={at >= 0 && at < items.length - 1 ? () => select(items[at + 1].id) : undefined} />
            )}
          </div>
        )}
      </div>
      {previewing && <RowsPreview ds={previewing} onClose={() => setPreviewing(null)} />}
    </>
  );
}
