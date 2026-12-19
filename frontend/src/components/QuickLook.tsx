import { FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, DatasetDetail, formatCount } from "../api";
import Icon from "./Icon";
import NewProjectDialog from "../discover/NewProjectDialog";

type Tab = "info" | "attributes" | "related";

export default function QuickLook({
  id,
  onClose,
  onPrev,
  onNext,
  onChanged,
  onPreview,
}: {
  id: string;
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
  const navigate = useNavigate();

  useEffect(() => {
    setDs(null);
    setError("");
    api.detail(id).then(setDs).catch((e) => setError(String(e.message ?? e)));
  }, [id]);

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

  async function remove() {
    if (!ds || !window.confirm(`Remove "${ds.name}" from the catalog? The source data is not changed.`)) return;
    await api.remove(ds.id);
    onChanged();
    onClose();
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
              {ds.name} <span className="muted">({formatCount(ds.num_rows)} records)</span>
            </h3>
            <div className="tabs small">
              <button className={tab === "info" ? "active" : ""} onClick={() => setTab("info")}>Data set info</button>
              <button className={tab === "attributes" ? "active" : ""} onClick={() => setTab("attributes")}>
                Attributes ({ds.attributes.length})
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
                {ds.description && <p>{ds.description}</p>}
                <dl>
                  <dt>Source</dt>
                  <dd>{ds.source_uri || ds.id}</dd>
                  <dt>Type</dt>
                  <dd>{ds.source_type}{ds.file_format ? ` (${ds.file_format})` : ""}</dd>
                  <dt>Location</dt>
                  <dd>{ds.location}</dd>
                  <dt>Sample</dt>
                  <dd>{formatCount(ds.sample_rows)} of {formatCount(ds.num_rows)} records</dd>
                  <dt>Status</dt>
                  <dd className={ds.status === "error" ? "error" : ""}>{ds.status}{ds.error ? `: ${ds.error}` : ""}</dd>
                </dl>
              </div>
            )}
            {tab === "attributes" && (
              <div className="table-scroll short">
                <table className="grid compact">
                  <thead>
                    <tr><th>Attribute</th><th>Type</th><th>Distinct</th><th>Null %</th><th>Info potential</th></tr>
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
                {ds.related.length === 0 && <li className="muted">No data sets share attribute names with this one.</li>}
                {ds.related.map((r) => (
                  <li key={r.id}>
                    <strong>{r.name}</strong> <span className="muted">shares {r.shared_attributes.join(", ")}</span>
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
          <button className="link" onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}/explore`)} disabled={ds.status !== "ready"}>
            Explore
          </button>
          <button className="link" onClick={() => navigate(`/datasets/${encodeURIComponent(ds.id)}/transform`)} disabled={ds.status !== "ready"}>
            Transform
          </button>
          <button className="link" onClick={() => setNewProject(true)} disabled={ds.status !== "ready"}>New project with this data set</button>
          <button className="link" onClick={onPreview}>Preview</button>
          <button className="link" onClick={reprofile}>Re-profile</button>
          <button className="link danger" onClick={remove}>Remove from catalog</button>
          {ds.projects?.length > 0 && (
            <>
              <h4>Used in projects</h4>
              {ds.projects.map((p) => (
                <button key={p.id} className="link small" onClick={() => navigate(`/projects/${p.id}`)}>{p.name}</button>
              ))}
            </>
          )}
          <h4>Summary</h4>
          <p><strong>{ds.views}</strong> views</p>
          <p className="muted small">Last updated<br />{new Date(ds.updated_at).toLocaleString()}</p>
        </div>
      )}
      {newProject && ds && <NewProjectDialog initialDataset={ds.id} onClose={() => setNewProject(false)} />}
      <button className="icon-btn ql-close" onClick={onClose} aria-label="Close quick look"><Icon name="close" /></button>
      {onNext && (
        <button className="ql-nav right" onClick={onNext} aria-label="Next data set"><Icon name="chevronRight" size={28} /></button>
      )}
    </div>
  );
}
