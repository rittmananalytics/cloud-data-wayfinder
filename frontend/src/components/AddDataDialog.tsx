import { FormEvent, useEffect, useState } from "react";
import { api } from "../api";
import Icon from "./Icon";

type Mode = "dataset" | "table" | "files";

export default function AddDataDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [mode, setMode] = useState<Mode>("dataset");
  const [projects, setProjects] = useState<string[]>([]);
  const [project, setProject] = useState("");
  const [sources, setSources] = useState<{ id: string; location: string }[] | null>(null);
  const [dataset, setDataset] = useState("");
  const [table, setTable] = useState("");
  const [files, setFiles] = useState({ uri: "", format: "parquet", name: "", location: "EU", description: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    api.sourceProjects().then((r) => {
      setProjects(r.projects);
      setProject(r.default);
      if (!r.default) setSources([]);
    }).catch((e) => setError(String(e.message ?? e)));
  }, []);

  useEffect(() => {
    if (!project) return;
    setSources(null);
    setDataset("");
    setError("");
    api.sources(project).then(setSources).catch((e) => {
      setSources([]);
      setError(String(e.message ?? e));
    });
  }, [project]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      if (mode === "dataset") await api.scan(dataset);
      if (mode === "table") await api.registerTable(table);
      if (mode === "files") await api.registerFiles(files);
      onAdded();
      onClose();
    } catch (err) {
      setError(String((err as Error).message ?? err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="Add data" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <h3>Add data</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="segmented" role="tablist">
          {(["dataset", "table", "files"] as Mode[]).map((m) => (
            <button type="button" key={m} role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => setMode(m)}>
              {m === "dataset" ? "BigQuery dataset" : m === "table" ? "BigQuery table" : "Cloud Storage files"}
            </button>
          ))}
        </div>

        {mode === "dataset" && projects.length > 1 && (
          <label>
            Project
            <select value={project} onChange={(e) => setProject(e.target.value)}>
              {projects.map((p) => <option key={p} value={p}>{p}</option>)}
            </select>
          </label>
        )}
        {mode === "dataset" && (
          <label>
            Register every table and view in a dataset
            <select value={dataset} onChange={(e) => setDataset(e.target.value)} required>
              <option value="">
                {sources === null ? "Loading datasets…" : sources.length ? "Choose a dataset…" : "No datasets found"}
              </option>
              {(sources ?? []).map((s) => (
                <option key={s.id} value={s.id}>{s.id} ({s.location})</option>
              ))}
            </select>
          </label>
        )}
        {mode === "table" && (
          <label>
            Table or view ID
            <input value={table} onChange={(e) => setTable(e.target.value)} placeholder="project.dataset.table" required />
          </label>
        )}
        {mode === "files" && (
          <>
            <label>
              Name
              <input value={files.name} onChange={(e) => setFiles({ ...files, name: e.target.value })} required />
            </label>
            <label>
              GCS URI (wildcards allowed; for Iceberg, the metadata JSON file)
              <input value={files.uri} onChange={(e) => setFiles({ ...files, uri: e.target.value })} placeholder="gs://bucket/path/*.parquet" required />
            </label>
            <div className="row">
              <label>
                Format
                <select value={files.format} onChange={(e) => setFiles({ ...files, format: e.target.value })}>
                  {["csv", "json", "parquet", "orc", "avro", "iceberg"].map((f) => <option key={f}>{f}</option>)}
                </select>
              </label>
              <label>
                BigQuery location
                <input value={files.location} onChange={(e) => setFiles({ ...files, location: e.target.value })} required />
              </label>
            </div>
            <label>
              Description
              <input value={files.description} onChange={(e) => setFiles({ ...files, description: e.target.value })} />
            </label>
          </>
        )}
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add"}</button>
        </div>
        <p className="muted small">Wayfinder samples and profiles each data set after it is added. Large tables take a minute or two.</p>
      </form>
    </div>
  );
}
