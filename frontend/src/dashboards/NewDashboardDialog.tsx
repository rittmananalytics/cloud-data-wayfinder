import { FormEvent, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api, Dataset } from "../api";
import { Dialog } from "../components/ui";

export default function NewDashboardDialog({ onClose, initialDataset = "" }: { onClose: () => void; initialDataset?: string }) {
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
      if (first) setName((n) => n || first.name);
    }).catch((e) => setError(String(e.message ?? e)));
  }, [initialDataset]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const p = await api.createProject(name.trim(), description.trim(), datasetId ? [datasetId] : []);
      navigate(`/dashboards/${p.id}?edit=1`);
    } catch (err) {
      setError(String((err as Error).message ?? err));
      setBusy(false);
    }
  }
  return (
    <Dialog title="New dashboard" onClose={onClose} actions={
      <>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="new-dashboard" className="btn primary" disabled={busy || !name.trim()}>Create dashboard</button>
      </>
    }>
      <form id="new-dashboard" className="stack" onSubmit={submit}>
        <label className="field">Data set
          <select value={datasetId} onChange={(e) => {
            const old = datasets.find((d) => d.id === datasetId)?.name ?? "";
            setDatasetId(e.target.value);
            if (!name || name === old) setName(datasets.find((d) => d.id === e.target.value)?.name ?? "");
          }}>
            <option value="">None for now</option>
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <label className="field">Name<input value={name} onChange={(e) => setName(e.target.value)} required maxLength={200} autoFocus /></label>
        <label className="field">Description<input value={description} onChange={(e) => setDescription(e.target.value)} placeholder="Optional" /></label>
        <p className="muted small">The first page starts with a row count and a table. You can add other data sets later.</p>
        {error && <p className="inline-error">{error}</p>}
      </form>
    </Dialog>
  );
}
