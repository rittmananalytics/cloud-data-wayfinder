import { FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, Dataset } from "../api";
import Icon from "../components/Icon";

export default function NewProjectDialog({ onClose, initialDataset = "" }: { onClose: () => void; initialDataset?: string }) {
  const navigate = useNavigate();
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [datasetId, setDatasetId] = useState(initialDataset);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    api.search({ sort: "name" }).then((r) => {
      const ready = r.items.filter((d) => d.status === "ready");
      setDatasets(ready);
      const first = ready.find((d) => d.id === initialDataset);
      if (first && !name) setName(first.name);
    }).catch((e) => setError(String(e.message ?? e)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const p = await api.createProject(name.trim(), description.trim(), datasetId ? [datasetId] : []);
      navigate(`/dashboards/${p.id}`);
    } catch (err) {
      setError(String((err as Error).message ?? err));
      setBusy(false);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className="modal" role="dialog" aria-label="New project" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <h3>New project</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <label>Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoFocus /></label>
        <label>Description<input value={description} onChange={(e) => setDescription(e.target.value)} /></label>
        <label>
          First data set
          <select value={datasetId} onChange={(e) => { setDatasetId(e.target.value); if (!name) setName(datasets.find((d) => d.id === e.target.value)?.name ?? ""); }}>
            <option value="">None for now</option>
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name} ({d.id})</option>)}
          </select>
        </label>
        <p className="muted small">The first page starts with a record count and a results table. Add charts and other components from there.</p>
        {error && <p className="error small">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || !name.trim()}>Create project</button>
        </div>
      </form>
    </div>
  );
}
