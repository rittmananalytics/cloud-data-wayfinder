import { FormEvent, ReactNode, useCallback, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, Attribute, DatasetDetail, formatCount, Project, SuggestedDescription } from "../api";
import { useSession } from "../auth/session";
import { kindIcon, KIND_LABELS, percent } from "../analyze/format";
import Spark, { spread } from "../analyze/Spark";
import Icon from "../components/Icon";
import { MenuItem, Popover, Seg } from "../components/ui";
import NewDashboardDialog from "../dashboards/NewDashboardDialog";
import { useWorkspace } from "../workspace";
import { DatasetStatus } from "./DatasetCards";
import RowsPreview, { RowsTable } from "./RowsPreview";
import { sourceLabel } from "./source";

type Tab = "overview" | "columns" | "rows" | "related";

const TOP_COLUMNS = 5;
const useful = (a: Attribute, b: Attribute) => b.information_potential - a.information_potential || a.name.localeCompare(b.name);

function ColumnRow({ attr }: { attr: Attribute }) {
  return (
    <li className="column-row">
      <Icon name={kindIcon(attr.kind)} size={15} />
      <span className="column-name" title={attr.name}>{attr.name}</span>
      <Spark attr={attr} width={168} height={26} />
      <span className="muted small end">{spread(attr)}</span>
    </li>
  );
}

/** Lists the dashboards a data set can be added to. */
function AddToDashboard({ ds, onNew }: { ds: DatasetDetail; onNew: () => void }) {
  const [items, setItems] = useState<Project[] | null>(null);
  const navigate = useNavigate();
  useEffect(() => { api.projects().then(setItems).catch(() => setItems([])); }, []);
  async function add(p: Project) {
    if (!p.dataset_ids.includes(ds.id)) await api.addProjectDataset(p.id, ds.id);
    navigate(`/dashboards/${p.id}`);
  }
  return (
    <>
      <MenuItem icon="plus" onClick={onNew}>New dashboard</MenuItem>
      {items === null && <p className="menu-title">Loading…</p>}
      {items && items.length > 0 && <hr className="menu-sep" />}
      {items?.map((p) => (
        <MenuItem key={p.id} icon="dashboard" onClick={() => add(p)} end={p.dataset_ids.includes(ds.id) ? "Added" : undefined}>{p.name}</MenuItem>
      ))}
    </>
  );
}

/** Details of one data set, across the page under its card. */
export default function DatasetPanel({ id, onClose, onPrev, onNext, onChanged }: {
  id: string; onClose: () => void; onPrev?: () => void; onNext?: () => void; onChanged: () => void;
}) {
  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [tab, setTab] = useState<Tab>("overview");
  const [error, setError] = useState("");
  const [adding, setAdding] = useState(false);
  const [tagText, setTagText] = useState("");
  const [newDashboard, setNewDashboard] = useState(false);
  const [previewing, setPreviewing] = useState(false);
  const [editing, setEditing] = useState(false);
  const [descText, setDescText] = useState("");
  const [suggested, setSuggested] = useState<SuggestedDescription | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const { llm } = useSession();
  const { isPinned, togglePin } = useWorkspace();
  const panel = useRef<HTMLElement>(null);
  const [params] = useSearchParams();
  const other = (ds: string) => `/?${new URLSearchParams(params.get("view") === "all" ? { view: "all", ds } : { ds })}`;

  const load = useCallback(() => api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e))), [id]);
  useEffect(() => {
    setDs(null);
    setError("");
    setEditing(false);
    setAdding(false);
    setSuggested(null);
    load();
  }, [load]);

  // Bring the details into view when they open or change to another data set.
  const shown = ds?.id;
  useEffect(() => { if (shown) panel.current?.scrollIntoView({ block: "nearest" }); }, [shown]);

  // Follow a data set that is still being profiled.
  useEffect(() => {
    if (!ds || ds.status === "ready" || ds.status === "error") return;
    const t = window.setTimeout(load, 3000);
    return () => window.clearTimeout(t);
  }, [ds, load]);

  const fail = (e: unknown) => setError(e instanceof Error ? e.message : String(e));

  async function setTags(tags: string[]) {
    if (!ds) return;
    setDs({ ...ds, tags: await api.setTags(ds.id, tags) });
    onChanged();
  }

  async function addTag(e: FormEvent) {
    e.preventDefault();
    if (!ds || !tagText.trim()) { setAdding(false); return; }
    await setTags([...ds.tags, tagText.trim()]).catch(fail);
    setTagText("");
  }

  async function saveDescription() {
    if (!ds) return;
    try {
      await api.setDescription(ds.id, descText);
      setDs({ ...ds, description: descText.trim() });
      setEditing(false);
      setSuggested(null);
      onChanged();
    } catch (e) { fail(e); }
  }

  async function suggest() {
    if (!ds) return;
    setSuggesting(true);
    setError("");
    try {
      const s = await api.suggestDescription(ds.id);
      setSuggested(s);
      setDescText(s.description);
      setEditing(true);
    } catch (e) { fail(e); } finally { setSuggesting(false); }
  }

  async function remove() {
    if (!ds || !window.confirm(`Remove "${ds.name}" from the Library? ${ds.source_type === "upload" ? "The table made from the uploaded file is deleted." : "The source data is not changed."}`)) return;
    try {
      await api.remove(ds.id);
      onChanged();
      onClose();
    } catch (e) { fail(e); }
  }

  async function reprofile() {
    if (!ds) return;
    await api.reprofile(ds.id).catch(fail);
    setDs({ ...ds, status: "profiling" });
    onChanged();
  }

  const ready = ds?.status === "ready";
  const cells = ds?.attributes.reduce((n, a) => n + a.rows, 0) ?? 0;
  const missing = ds?.attributes.reduce((n, a) => n + a.nulls, 0) ?? 0;
  const columns = ds ? [...ds.attributes].sort(useful) : [];
  const stat = (value: ReactNode, label: string) => <div><strong>{value}</strong><span className="muted small">{label}</span></div>;
  const to = (module: string) => `/datasets/${encodeURIComponent(id)}/${module}`;

  return (
    <aside className="panel ds-panel" aria-label="Data set details" ref={panel}>
      <div className="ds-panel-head">
        <h2>{ds?.name ?? "Loading…"}</h2>
        {ds && <DatasetStatus d={ds} />}
        <span className="spacer" />
        <button type="button" className="icon-btn" onClick={onPrev} disabled={!onPrev} aria-label="Previous data set"><Icon name="chevron-left" size={17} /></button>
        <button type="button" className="icon-btn" onClick={onNext} disabled={!onNext} aria-label="Next data set"><Icon name="chevron-right" size={17} /></button>
        <button type="button" className="icon-btn" onClick={onClose} aria-label="Close details"><Icon name="close" size={17} /></button>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      {ds && (
        <>
          {ds.status === "error" && <p className="error">{ds.error || "This data set could not be read."}</p>}
          <div className={tab === "overview" ? "ds-body split" : "ds-body"}>
            <div className="ds-about">
              {editing ? (
                <div className="stack">
                  <textarea value={descText} onChange={(e) => setDescText(e.target.value)} rows={3} maxLength={2000} aria-label="Description" autoFocus />
                  {suggested && suggested.tags.length > 0 && (
                    <p className="small">Suggested tags: {suggested.tags.join(", ")}{" "}
                      <button className="link" type="button" onClick={() => setTags([...new Set([...ds.tags, ...suggested.tags])]).then(() => setSuggested({ ...suggested, tags: [] }))}>Add tags</button></p>
                  )}
                  {suggested && suggested.attribute_notes.length > 0 && (
                    <ul className="small muted notes">{suggested.attribute_notes.map((n) => <li key={n.attribute}><strong>{n.attribute}</strong>: {n.note}</li>)}</ul>
                  )}
                  {suggested && <p className="muted small">Suggested by a language model from the columns and common values. Edit before you save.</p>}
                  <div className="row-actions">
                    <button className="btn small primary" type="button" onClick={saveDescription}>Save description</button>
                    <button className="btn small" type="button" onClick={() => { setEditing(false); setSuggested(null); }}>Cancel</button>
                  </div>
                </div>
              ) : (
                <p className="ds-desc">
                  {ds.description || <span className="muted">No description.</span>}{" "}
                  <button type="button" className="link" onClick={() => { setDescText(ds.description); setEditing(true); }}>{ds.description ? "Edit" : "Add one"}</button>
                  {llm && ready && !ds.description && <>{" or "}<button type="button" className="link" disabled={suggesting} onClick={suggest}>{suggesting ? "suggesting…" : "suggest one"}</button></>}
                </p>
              )}
              <div className="tag-row">
                {ds.tags.map((t) => (
                  <span key={t} className="chip">{t}
                    <button type="button" onClick={() => setTags(ds.tags.filter((x) => x !== t)).catch(fail)} aria-label={`Remove tag ${t}`}><Icon name="close" size={12} /></button>
                  </span>
                ))}
                {adding ? (
                  <form onSubmit={addTag}><input autoFocus value={tagText} onChange={(e) => setTagText(e.target.value)} onBlur={() => { if (!tagText.trim()) setAdding(false); }} placeholder="Tag name" aria-label="Tag name" /></form>
                ) : <button type="button" className="btn small ghost" onClick={() => setAdding(true)}><Icon name="plus" size={14} />Add tag</button>}
              </div>
              <Seg<Tab> label="Details" value={tab} onChange={setTab} items={[
                { id: "overview", label: "Overview" },
                { id: "columns", label: `${ds.attributes.length} columns` },
                { id: "rows", label: "Preview" },
                { id: "related", label: "Related" },
              ]} />
            </div>
            <div className="ds-side">
              <div className="row-actions">
                {ready ? <Link className="btn primary" to={to("analyze")}><Icon name="trend" size={16} />Analyze</Link> : <button className="btn primary" disabled><Icon name="trend" size={16} />Analyze</button>}
                {ready ? <Link className="btn" to={to("wrangle")}><Icon name="route" size={16} />Wrangle</Link> : <button className="btn" disabled><Icon name="route" size={16} />Wrangle</button>}
                <Popover role="menu" panelLabel="Add to dashboard" disabled={!ready} button={<><Icon name="dashboard" size={16} />Add to dashboard</>}>
                  <AddToDashboard ds={ds} onNew={() => setNewDashboard(true)} />
                </Popover>
                <Popover role="menu" className="btn icon" label="More actions" align="right" button={<Icon name="more" size={16} />}>
                  <MenuItem icon="tack" onClick={() => togglePin("dataset", ds.id)}>{isPinned("dataset", ds.id) ? "Unpin from the menu" : "Pin to the menu"}</MenuItem>
                  {llm && ready && <MenuItem icon="sparkle" onClick={suggest}>Suggest a description</MenuItem>}
                  <MenuItem icon="refresh" onClick={reprofile}>Profile again</MenuItem>
                  <hr className="menu-sep" />
                  <MenuItem icon="trash" danger onClick={remove}>Remove from the Library</MenuItem>
                </Popover>
              </div>
              {tab === "overview" && (
                <dl className="facts">
                  <dt>Source</dt><dd>{sourceLabel(ds)}<br /><span className="muted">{ds.source_uri || ds.id}</span></dd>
                  <dt>Location</dt><dd>{ds.location}</dd>
                  <dt>Used in</dt>
                  <dd>{ds.projects.length === 0 ? <span className="muted">No dashboards yet</span> : ds.projects.map((p, i) => <span key={p.id}>{i > 0 && ", "}<Link to={`/dashboards/${p.id}`}>{p.name}</Link></span>)}</dd>
                  <dt>Joins to</dt>
                  <dd>{ds.related.length === 0 ? <span className="muted">No other data set</span> : ds.related.map((r, i) => (
                    <span key={r.id}>{i > 0 && ", "}<Link to={other(r.id)}>{r.name}</Link> on {(r.matches?.map((m) => m.name) ?? r.shared_attributes).join(", ")}</span>
                  ))}</dd>
                </dl>
              )}
            </div>
            <div className="ds-content">
              {tab === "overview" && (
                <div className="stack">
                  <div className="stat-row">
                    {stat(formatCount(ds.num_rows), ds.sample_rows !== null && ds.num_rows !== null && ds.sample_rows < ds.num_rows ? `rows, ${formatCount(ds.sample_rows)} sampled` : "rows, all sampled")}
                    {stat(ds.num_attributes ?? "?", "columns")}
                    {cells > 0 && stat(percent(cells - missing, cells), "of cells filled")}
                    {stat(ds.views.toLocaleString(), ds.views === 1 ? "view" : "views")}
                  </div>
                  <ul className="column-rows" aria-label="Most useful columns">{columns.slice(0, TOP_COLUMNS).map((a) => <ColumnRow key={a.name} attr={a} />)}</ul>
                  {columns.length > TOP_COLUMNS && <button type="button" className="link start" onClick={() => setTab("columns")}>See all {columns.length} columns</button>}
                </div>
              )}
              {tab === "columns" && (
                <div className="table-scroll">
                  <table className="list plain" aria-label="Columns">
                    <thead><tr><th>Column</th><th>Kind</th><th className="num">Values</th><th className="num">Missing</th><th className="num">Usefulness</th></tr></thead>
                    <tbody>
                      {columns.map((a) => (
                        <tr key={a.name}>
                          <td><Link to={`${to("analyze")}?${new URLSearchParams({ col: a.name })}`}>{a.name}</Link></td>
                          <td>{KIND_LABELS[a.kind] ?? a.kind}{a.semantic_type && a.semantic_type !== a.kind ? `, looks like ${a.semantic_type}` : ""}</td>
                          <td className="num">{formatCount(a.distinct)}</td>
                          <td className="num">{percent(a.nulls, a.rows)}</td>
                          <td className="num">{Math.round(a.information_potential * 100)}%</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              {tab === "rows" && (
                <>
                  <RowsTable id={ds.id} />
                  <button type="button" className="btn small start" onClick={() => setPreviewing(true)}><Icon name="expand" size={15} />Show more rows</button>
                </>
              )}
              {tab === "related" && (
                <ul className="related">
                  {ds.related.length === 0 && <li className="muted">No other data set has columns with the same name and matching values.</li>}
                  {ds.related.map((r) => (
                    <li key={r.id}>
                      <Link to={other(r.id)}>{r.name}</Link>{" "}
                      <span className="muted">shares {(r.matches ?? r.shared_attributes.map((name) => ({ name, overlap: 0 })))
                        .map((m) => (m.overlap ? `${m.name} (${Math.round(m.overlap * 100)}% of values match)` : m.name)).join(", ")}</span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </>
      )}
      {previewing && ds && <RowsPreview ds={ds} onClose={() => setPreviewing(false)} />}
      {newDashboard && ds && <NewDashboardDialog initialDataset={ds.id} onClose={() => setNewDashboard(false)} />}
    </aside>
  );
}
