import { FormEvent, useEffect, useMemo, useState } from "react";
import { api, Paged, SourceFile } from "../api";
import Icon from "../components/Icon";
import { ListStatus, matches, message, ProjectPicker, SHOW, usePaged } from "./pickers";
import type { AddProps, Projects } from "../pages/AddDataPage";

type Files = { uri: string; format: string; name: string; location: string; description: string };

const FORMATS: Record<string, string> = { csv: "csv", json: "json", jsonl: "json", ndjson: "json", parquet: "parquet", orc: "orc", avro: "avro" };

function extension(name: string) {
  if (name.endsWith(".metadata.json")) return "metadata.json";
  const m = /\.([a-z0-9]+)$/i.exec(name);
  return m ? m[1].toLowerCase() : "";
}

function formatOf(name: string) {
  const ext = extension(name);
  return ext === "metadata.json" ? "iceberg" : FORMATS[ext] ?? "";
}

/** BigQuery location for a bucket: dual-regions map to their multi-region. */
export function bigQueryLocation(bucketLocation: string) {
  const loc = bucketLocation.toUpperCase();
  if (loc === "EU" || loc.startsWith("EUR")) return "EU";
  if (loc === "US" || loc.startsWith("NAM")) return "US";
  return bucketLocation.toLowerCase();
}

function niceName(path: string) {
  const last = path.replace(/\/$/, "").split("/").pop() ?? "";
  return last.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
}

function formatSize(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let v = bytes / 1024;
  let i = 0;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(v < 10 ? 1 : 0)} ${units[i]}`;
}

type Entry = { kind: "folder"; path: string } | ({ kind: "file" } & SourceFile);

function BucketBrowser({ project, selected, onPick }: {
  project: string;
  selected: string;
  onPick: (f: Partial<Files>) => void;
}) {
  const [bucket, setBucket] = useState<{ name: string; location: string } | null>(null);
  const [prefix, setPrefix] = useState("");
  const [filter, setFilter] = useState("");
  const [typed, setTyped] = useState("");
  const buckets = usePaged(project ? (t) => api.sourceBuckets(project, t) : null, project);
  const loadEntries = useMemo(() => bucket ? async (t: string): Promise<Paged<Entry>> => {
    const r = await api.sourceObjects(bucket.name, prefix, t);
    return {
      items: [...r.folders.map((p) => ({ kind: "folder" as const, path: p })), ...r.files.map((f) => ({ kind: "file" as const, ...f }))],
      next_page_token: r.next_page_token,
    };
  } : null, [bucket, prefix]);
  const entries = usePaged<Entry>(loadEntries, bucket ? `${bucket.name}/${prefix}` : "");

  useEffect(() => { setBucket(null); setPrefix(""); }, [project]);
  useEffect(() => setFilter(""), [bucket, prefix]);

  if (!bucket) {
    const found = (buckets.items ?? []).filter((b) => matches(b.name, filter));
    return (
      <div className="picker">
        <input aria-label="Filter buckets" placeholder="Filter buckets" value={filter} onChange={(e) => setFilter(e.target.value)} />
        <ul className="picker-list" aria-label="Buckets">
          {found.slice(0, SHOW).map((b) => (
            <li key={b.name}>
              <button type="button" className="picker-row" onClick={() => setBucket(b)}>
                <Icon name="folder" />
                <span className="picker-name">{b.name}</span>
                <span className="muted small">{b.location}</span>
                <Icon name="chevron-right" />
              </button>
            </li>
          ))}
        </ul>
        <ListStatus total={buckets.items === null ? null : found.length} shown={Math.min(found.length, SHOW)} loading={buckets.loading} noun="bucket" />
        {buckets.error && <p className="picker-error" role="status">{buckets.error}</p>}
        <div className="picker-path">
          <span className="muted small">Or open a bucket you can read but not list:</span>
          <input aria-label="Bucket to open" placeholder="bucket-name" value={typed} onChange={(e) => setTyped(e.target.value.trim().replace(/^gs:\/\//, "").replace(/\/.*$/, ""))} />
          <button type="button" className="btn small" disabled={!typed} onClick={() => setBucket({ name: typed, location: "" })}>Open</button>
        </div>
      </div>
    );
  }

  const location = bigQueryLocation(bucket.location);
  const all = entries.items ?? [];
  const found = all.filter((e) => matches(e.kind === "folder" ? e.path.slice(prefix.length) : e.name.slice(prefix.length), filter));
  const files = all.filter((e): e is Entry & { kind: "file" } => e.kind === "file");
  // A folder of files is read with a wildcard on the most common file type in it.
  const counts = new Map<string, number>();
  for (const f of files) { const ext = extension(f.name); if (FORMATS[ext]) counts.set(ext, (counts.get(ext) ?? 0) + 1); }
  const common = [...counts.entries()].sort((a, b) => b[1] - a[1])[0]?.[0] ?? "";
  const parts = prefix.split("/").filter(Boolean);
  return (
    <div className="picker">
      <div className="picker-path" aria-label="Folder path">
        <button type="button" className="link-btn" onClick={() => setBucket(null)}><Icon name="chevron-left" /> Buckets</button>
        <button type="button" className="link-btn" onClick={() => setPrefix("")}>{bucket.name}</button>
        {parts.map((p, i) => (
          <span key={i}>/ <button type="button" className="link-btn" onClick={() => setPrefix(parts.slice(0, i + 1).join("/") + "/")}>{p}</button></span>
        ))}
        {common && (
          <button type="button" className="btn small picker-use" onClick={() => onPick({
            uri: `gs://${bucket.name}/${prefix}*.${common}`, format: FORMATS[common], name: niceName(prefix || bucket.name), location,
          })}>Use all .{common} files here</button>
        )}
      </div>
      <input aria-label="Filter files" placeholder="Filter files and folders" value={filter} onChange={(e) => setFilter(e.target.value)} />
      <ul className="picker-list" aria-label="Files and folders">
        {found.slice(0, SHOW).map((e) => e.kind === "folder" ? (
          <li key={e.path}>
            <button type="button" className="picker-row" onClick={() => setPrefix(e.path)}>
              <Icon name="folder" />
              <span className="picker-name">{e.path.slice(prefix.length)}</span>
              <Icon name="chevron-right" />
            </button>
          </li>
        ) : (
          <li key={e.name}>
            <button type="button" className={`picker-row${selected === `gs://${bucket.name}/${e.name}` ? " chosen" : ""}`}
              onClick={() => onPick({ uri: `gs://${bucket.name}/${e.name}`, format: formatOf(e.name) || undefined, name: niceName(e.name), location })}>
              <Icon name="file" />
              <span className="picker-name">{e.name.slice(prefix.length)}</span>
              <span className="muted small">{formatSize(e.size)}</span>
            </button>
          </li>
        ))}
      </ul>
      <ListStatus total={entries.items === null ? null : found.length} shown={Math.min(found.length, SHOW)} loading={entries.loading} noun="item" />
      {entries.error && <p className="picker-error" role="status">{entries.error}</p>}
    </div>
  );
}

/** Add files from Cloud Storage: find them in a bucket, or type their address. */
export default function AddStorage({ projects, project, onProject, onAdded, onCancel }: AddProps & Projects) {
  const [files, setFiles] = useState<Files>({ uri: "", format: "parquet", name: "", location: "EU", description: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.registerFiles(files);
      onAdded();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }

  return (
    <form className="add-panel panel" onSubmit={submit} aria-label="Cloud Storage">
      <div className="add-top"><ProjectPicker projects={projects} project={project} onChoose={onProject} /></div>
      <div className="add-storage">
        {project ? <BucketBrowser project={project} selected={files.uri}
          onPick={(f) => setFiles((old) => ({ ...old, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }))} />
          : <p className="muted">{projects.items === null ? "Loading projects…" : "Type a project ID above to browse its buckets."}</p>}
        <div className="stack">
          <label className="field">
            Files to add
            <input value={files.uri} onChange={(e) => setFiles({ ...files, uri: e.target.value })} placeholder="gs://bucket/path/*.parquet" required />
            <span className="muted small">Use * for several files. For Iceberg, give the metadata JSON file.</span>
          </label>
          <label className="field">
            Name
            <input value={files.name} onChange={(e) => setFiles({ ...files, name: e.target.value })} required />
          </label>
          <div className="field-pair">
            <label className="field">
              Format
              <select value={files.format} onChange={(e) => setFiles({ ...files, format: e.target.value })}>
                {["csv", "json", "parquet", "orc", "avro", "iceberg"].map((f) => <option key={f}>{f}</option>)}
              </select>
            </label>
            <label className="field">
              BigQuery location
              <input value={files.location} onChange={(e) => setFiles({ ...files, location: e.target.value })} required />
            </label>
          </div>
          <label className="field">
            Description
            <input value={files.description} onChange={(e) => setFiles({ ...files, description: e.target.value })} placeholder="What is one row?" />
          </label>
        </div>
      </div>
      <div className="add-foot">
        {error ? <p className="error" role="alert">{error}</p>
          : <p className="muted">The files stay where they are. Wayfinder reads them through BigQuery and profiles a sample.</p>}
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="submit" className="btn primary" disabled={busy}>{busy ? "Adding…" : "Add data set"}</button>
      </div>
    </form>
  );
}
