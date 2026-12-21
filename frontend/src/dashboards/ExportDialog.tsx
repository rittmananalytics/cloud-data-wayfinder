import { FormEvent, useEffect, useState } from "react";
import { api, plural, ProjectDataset, RefinementMap } from "../api";
import { Dialog } from "../components/ui";
import { filtersText, Names } from "./words";

type Destination = "csv" | "bigquery" | "gcs";

/** Writes the filtered rows of a data set to a file, a BigQuery table or Cloud Storage. */
export default function ExportDialog({ datasets, defaultDataset, filters, counts, names, onClose }: {
  datasets: ProjectDataset[]; defaultDataset: string; filters: RefinementMap;
  counts: Record<string, { count: number; total: number }>; names: Names; onClose: () => void;
}) {
  const [datasetId, setDatasetId] = useState(defaultDataset);
  const [destination, setDestination] = useState<Destination>("csv");
  const [project, dataset, table] = datasetId.split(".");
  const [target, setTarget] = useState("");
  const [uri, setUri] = useState("");
  const [format, setFormat] = useState<"csv" | "parquet">("parquet");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState("");
  useEffect(() => setTarget(table ? `${project}.${dataset}.${table}_export` : ""), [project, dataset, table]);
  const refs = filters[datasetId] ?? [];
  const n = counts[datasetId];
  const text = filtersText({ [datasetId]: refs }, names);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    setDone("");
    try {
      const r = await api.exportData(datasetId, { refinements: refs, destination, table: target, uri, file_format: format });
      if (r.blob) {
        const a = document.createElement("a");
        a.href = URL.createObjectURL(r.blob);
        a.download = `${names.name(datasetId).replace(/[^A-Za-z0-9_-]+/g, "_")}.csv`;
        a.click();
        URL.revokeObjectURL(a.href);
        setDone(`Downloaded ${plural(r.rows, "row")}.${r.truncated ? " This is the first 200,000. Export to BigQuery or Cloud Storage for all of them." : ""}`);
      } else if (r.table) {
        setDone(`Created ${r.table} with ${plural(r.rows, "row")}.`);
      } else if (r.uri) {
        setDone(`Wrote ${r.uri}.`);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const option = (id: Destination, label: string) => (
    <label className="check"><input type="radio" name="destination" checked={destination === id} onChange={() => setDestination(id)} />{label}</label>
  );
  return (
    <Dialog title="Export data" onClose={onClose} actions={
      <>
        <button type="button" className="btn" onClick={onClose}>Close</button>
        <button type="submit" form="export-data" className="btn primary" disabled={busy || !datasetId}>{busy ? "Exporting…" : "Export"}</button>
      </>
    }>
      <form id="export-data" className="stack" onSubmit={submit}>
        <label className="field">Data set
          <select value={datasetId} onChange={(e) => setDatasetId(e.target.value)}>
            {datasets.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
          </select>
        </label>
        <p className="muted small">{n ? `${n.count.toLocaleString()} of ${n.total.toLocaleString()} rows` : "All rows"}{text ? `, where ${text}` : ", with no filters"}.</p>
        <fieldset className="choices">
          <legend>Send to</legend>
          {option("csv", "A CSV file on this computer")}
          {option("bigquery", "A BigQuery table")}
          {option("gcs", "Files in Cloud Storage")}
        </fieldset>
        {destination === "bigquery" && <label className="field">New table<input value={target} onChange={(e) => setTarget(e.target.value)} placeholder="project.dataset.table" required /></label>}
        {destination === "gcs" && (
          <div className="field-pair">
            <label className="field">Folder<input value={uri} onChange={(e) => setUri(e.target.value)} placeholder="gs://my-bucket/exports" required /></label>
            <label className="field">Format
              <select value={format} onChange={(e) => setFormat(e.target.value as "csv" | "parquet")}><option value="parquet">Parquet</option><option value="csv">CSV</option></select>
            </label>
          </div>
        )}
        {error && <p className="inline-error" role="alert">{error}</p>}
        {done && <p className="notice" role="status">{done}</p>}
      </form>
    </Dialog>
  );
}
