import { FormEvent, useEffect, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, DatasetDetail, formatCount, SuggestedDescription } from "../api";
import { useSession } from "../auth/session";
import Icon from "../components/Icon";
import NewDashboardDialog from "../dashboards/NewDashboardDialog";

type Tab = "info" | "attributes" | "related";

export default function QuickLook({
  id,
  listed,
  onClose,
  onPrev,
  onNext,
  onChanged,
  onPreview,
}: {
  id: string;
  /** The data set's state in the list. When it changes, the details are read again. */
  listed: string;
  onClose: () => void;
  onPrev?: () => void;
  onNext?: () => void;
  onChanged: () => void;
  onPreview: () => void;
}) {
  const [ds, setDs] = useState<DatasetDetail | null>(null);
  const [tab, setTab] = useState<Tab>("info");
  const [tagText, setTagText] = useState("");
  const [error, setError] = useState("");
  const [newProject, setNewProject] = useState(false);
  const [editing, setEditing] = useState(false);
  const [descText, setDescText] = useState("");
  const [suggested, setSuggested] = useState<SuggestedDescription | null>(null);
  const [suggesting, setSuggesting] = useState(false);
  const navigate = useNavigate();
  const { llm } = useSession();

  useEffect(() => {
    setDs(null);
    setError("");
    setEditing(false);
    setSuggested(null);
    api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e)));
  }, [id]);

  const seen = useRef(listed);
  useEffect(() => {
    if (seen.current === listed) return;
    seen.current = listed;
    api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e)));
  }, [id, listed]);

  async function addTag(e: FormEvent) {
    e.preventDefault();
    if (!ds || !tagText.trim()) return;
    const tags = await api.setTags(ds.id, [...ds.tags, tagText.trim()]);
    setDs({ ...ds, tags });
    setTagText("");
    onChanged();
  }

  async function removeTag(tag: string) {
    if (!ds) return;
    const tags = await api.setTags(ds.id, ds.tags.filter((t) => t !== tag));
    setDs({ ...ds, tags });
    onChanged();
  }

  function startEdit() {
    setDescText(ds?.description ?? "");
    setEditing(true);
  }

  async function saveDescription() {
    if (!ds) return;
    try {
      await api.setDescription(ds.id, descText);
      setDs({ ...ds, description: descText.trim() });
      setEditing(false);
      setSuggested(null);
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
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
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSuggesting(false);
    }
  }

  async function addSuggestedTags() {
    if (!ds || !suggested) return;
    const tags = await api.setTags(ds.id, [...new Set([...ds.tags, ...suggested.tags])]);
    setDs({ ...ds, tags });
    setSuggested({ ...suggested, tags: [] });
    onChanged();
  }

  async function remove() {
    if (!ds || !window.confirm(`Remove "${ds.name}" from the Library? The source data is not changed.`)) return;
    await api.remove(ds.id);
    onChanged();
    onClose();
  }

  async function setLatestOnly(on: boolean) {
    if (!ds) return;
    setError("");
    try {
      setDs({ ...ds, ...(await api.setLatestOnly(ds.id, on)) });
      onChanged();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  }

  async function reprofile() {
    if (!ds) return;
    await api.reprofile(ds.id);
    setDs({ ...ds, status: "profiling" });
    onChanged();
  }

  return (
    <div className="quicklook" role="region" aria-label="Quick look">
      {onPrev && (
        <button className="ql-nav left" onClick={onPrev} aria-label="Previous data set"><Icon name="chevronLeft" size={28} /></button>
      )}
      <div className="ql-body">
        {error && <p className="error">{error}</p>}
        {!ds && !error && <p className="muted">Loading…</p>}
        {ds && (
          <>
            <h3>
              {ds.name} <span className="muted">({formatCount(ds.num_rows)} rows)</span>
            </h3>
            <div className="tabs small">
              <button className={tab === "info" ? "active" : ""} onClick={() => setTab("info")}>Data set info</button>
              <button className={tab === "attributes" ? "active" : ""} onClick={() => setTab("attributes")}>
                Columns ({ds.attributes.length})
              </button>
              <button className={tab === "related" ? "active" : ""} onClick={() => setTab("related")}>
                Related data sets ({ds.related.length})
              </button>
            </div>
            {tab === "info" && (
              <div className="ql-info">
                <form className="tag-row" onSubmit={addTag}>
                  <Icon name="tag" size={15} />
                  {ds.tags.map((t) => (
                    <span key={t} className="chip">
                      {t}
                      <button type="button" onClick={() => removeTag(t)} aria-label={`Remove tag ${t}`}>×</button>
                    </span>
                  ))}
                  <input value={tagText} onChange={(e) => setTagText(e.target.value)} placeholder="Add tag" aria-label="Add tag" />
                </form>
                {!editing && ds.description && <p>{ds.description}</p>}
                {editing ? (
                  <div className="desc-edit">
                    <textarea value={descText} onChange={(e) => setDescText(e.target.value)} rows={3}
                      maxLength={2000} aria-label="Description" />
                    {suggested && suggested.tags.length > 0 && (
                      <p className="small">Suggested tags: {suggested.tags.join(", ")}{" "}
                        <button className="link" type="button" onClick={addSuggestedTags}>Add tags</button></p>
                    )}
                    {suggested && suggested.attribute_notes.length > 0 && (
                      <ul className="small muted">
                        {suggested.attribute_notes.map((n) => <li key={n.attribute}><strong>{n.attribute}</strong>: {n.note}</li>)}
                      </ul>
                    )}
                    {suggested && <p className="muted small">Suggested by a language model from the columns and common values. Edit before you save.</p>}
                    <div className="row-actions">
                      <button className="btn small primary" type="button" onClick={saveDescription}>Save description</button>
                      <button className="btn small" type="button" onClick={() => { setEditing(false); setSuggested(null); }}>Cancel</button>
                    </div>
                  </div>
                ) : (
                  <div className="row-actions">
                    <button className="link" type="button" onClick={startEdit}>
                      {ds.description ? "Edit description" : "Add description"}
                    </button>
                    {llm && ds.status === "ready" && (
                      <button className="link" type="button" onClick={suggest} disabled={suggesting}>
                        <Icon name="sparkle" size={12} /> {suggesting ? "Suggesting…" : "Suggest description"}
                      </button>
                    )}
                  </div>
                )}
                <dl>
                  <dt>Source</dt>
                  <dd>{ds.source_uri || ds.id}</dd>
                  <dt>Type</dt>
                  <dd>{ds.source_type}{ds.file_format ? ` (${ds.file_format})` : ""}</dd>
                  <dt>Location</dt>
                  <dd>{ds.location}</dd>
                  {ds.partition && (
                    <>
                      <dt>Partitions</dt>
                      <dd>
                        One for each {ds.partition.every}, by {ds.partition.load_time ? `load time (column ${ds.partition.column})` : ds.partition.column}
                        <label className="inline">
                          <input type="checkbox" checked={!!ds.latest_only} disabled={ds.status === "profiling"}
                            onChange={(e) => setLatestOnly(e.target.checked)} />
                          Read only the latest {ds.partition.every}
                        </label>
                      </dd>
                    </>
                  )}
                  <dt>Sample</dt>
                  <dd>{formatCount(ds.sample_rows)} of {formatCount(ds.num_rows)} rows</dd>
                  <dt>Status</dt>
                  <dd className={ds.status === "error" ? "error" : ""}>{ds.status}{ds.error ? `: ${ds.error}` : ""}</dd>
                </dl>
              </div>
            )}
            {tab === "attributes" && (
              <div className="table-scroll short">
                <table className="grid compact">
                  <thead>
                    <tr><th>Column</th><th>Type</th><th>Distinct</th><th>Null %</th><th>Info potential</th></tr>
                  </thead>
                  <tbody>
                    {ds.attributes.map((a) => (
                      <tr key={a.name}>
                        <td>{a.name}</td>
                        <td>{a.kind}{a.semantic_type ? ` (${a.semantic_type}?)` : ""}</td>
                        <td>{formatCount(a.distinct)}</td>
                        <td>{a.rows ? ((a.nulls / a.rows) * 100).toFixed(1) : "0.0"}</td>
                        <td>
                          <span className="bar"><span style={{ width: `${a.information_potential * 100}%` }} /></span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {tab === "related" && (
              <ul className="related">
                {ds.related.length === 0 && <li className="muted">No data sets have columns with the same name and matching values.</li>}
                {ds.related.map((r) => (
                  <li key={r.id}>
                    <strong>{r.name}</strong>{" "}
                    <span className="muted">
                      shares {(r.matches ?? r.shared_attributes.map((name) => ({ name, overlap: 0 })))
                        .map((m) => (m.overlap ? `${m.name} (${Math.round(m.overlap * 100)}% of values match)` : m.name)).join(", ")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </div>
      {ds && (
        <div className="ql-side">
          <h4>Actions</h4>
          <button className="link" onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}/analyze`)} disabled={ds.status !== "ready"}>
            Analyze
          </button>
          <button className="link" onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}/wrangle`)} disabled={ds.status !== "ready"}>
            Wrangle
          </button>
          <button className="link" onClick={() => setNewProject(true)} disabled={ds.status !== "ready"}>New dashboard with this data set</button>
          <button className="link" onClick={onPreview}>Preview</button>
          <button className="link" onClick={reprofile}>Re-profile</button>
          <button className="link danger" onClick={remove}>Remove from Library</button>
          {ds.projects?.length > 0 && (
            <>
              <h4>Used in dashboards</h4>
              {ds.projects.map((p) => (
                <button key={p.id} className="link small" onClick={() => navigate(`/dashboards/${p.id}`)}>{p.name}</button>
              ))}
            </>
          )}
          <h4>Summary</h4>
          <p><strong>{ds.views}</strong> views</p>
          <p className="muted small">Last updated<br />{new Date(ds.updated_at).toLocaleString()}</p>
        </div>
      )}
      {newProject && ds && <NewDashboardDialog initialDataset={ds.id} onClose={() => setNewProject(false)} />}
      <button className="icon-btn ql-close" onClick={onClose} aria-label="Close quick look"><Icon name="close" /></button>
      {onNext && (
        <button className="ql-nav right" onClick={onNext} aria-label="Next data set"><Icon name="chevronRight" size={28} /></button>
      )}
    </div>
  );
}
