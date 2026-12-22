import { FormEvent, useEffect, useMemo, useState } from "react";
import { api, Paged, SourceFile, SourceProject, SourceTable } from "../api";
import Icon from "../components/Icon";
import UploadWizard from "./UploadWizard";

type Mode = "dataset" | "table" | "files" | "upload";
type Files = { uri: string; format: string; name: string; location: string; description: string };

const message = (e: unknown) => String((e as Error)?.message ?? e);
/** Rows shown at once in a picker list; the filter narrows the rest. */
const SHOW = 300;

/** Loads a list one page at a time. The first page shows at once; later pages are appended as they arrive. */
function usePaged<T>(load: ((token: string) => Promise<Paged<T>>) | null, key: string) {
  const [items, setItems] = useState<T[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  useEffect(() => {
    setItems(null);
    setError("");
    if (!load) return;
    let live = true;
    setLoading(true);
    (async () => {
      let token = "";
      let all: T[] = [];
      try {
        do {
          const page = await load(token);
          if (!live) return;
          all = [...all, ...page.items];
          setItems(all);
          token = page.next_page_token;
        } while (token);
      } catch (e) {
        if (live) {
          setItems(all);
          setError(message(e));
        }
      }
      if (live) setLoading(false);
    })();
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  return { items, loading, error };
}

function matches(text: string, filter: string) {
  return text.toLowerCase().includes(filter.trim().toLowerCase());
}

function ListStatus({ total, shown, loading, noun }: { total: number | null; shown: number; loading: boolean; noun: string }) {
  if (total === null) return <p className="muted small picker-status">Loading {noun}s…</p>;
  return (
    <p className="muted small picker-status">
      {total === 0 && !loading ? `No ${noun}s found` : `${total.toLocaleString()} ${noun}${total === 1 ? "" : "s"}`}
      {loading && total > 0 && " so far, loading more…"}
      {shown < total && ` · showing ${shown}, type to narrow`}
    </p>
  );
}

/** A Google Cloud project ID, including domain-scoped IDs such as example.com:project. */
const PROJECT_ID = /^([a-z0-9.-]+:)?[a-z][a-z0-9-]{4,28}[a-z0-9]$/;
const PROJECTS_SHOWN = 100;

/** Choose a project: type to filter the projects you can access, or type any project ID. */
function ProjectPicker({ projects, project, onChoose }: {
  projects: { items: SourceProject[] | null; loading: boolean; error: string };
  project: string;
  onChoose: (id: string) => void;
}) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const all = projects.items ?? [];
  const found = all.filter((p) => matches(p.id, text) || matches(p.name, text));
  const shown = found.slice(0, PROJECTS_SHOWN);
  const typed = text.trim();
  const canUseTyped = PROJECT_ID.test(typed) && !all.some((p) => p.id === typed);
  const current = all.find((p) => p.id === project);

  function choose(id: string) {
    onChoose(id);
    setText("");
    setOpen(false);
  }

  function key(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === "ArrowDown") { e.preventDefault(); setOpen(true); setActive(Math.min(active + 1, shown.length - 1)); }
    if (e.key === "ArrowUp") { e.preventDefault(); setActive(Math.max(active - 1, 0)); }
    if (e.key === "Escape") { setOpen(false); setText(""); }
    if (e.key === "Enter") {
      e.preventDefault();
      if (shown[active]) choose(shown[active].id);
      else if (canUseTyped) choose(typed);
    }
  }

  return (
    <div className="project-picker">
      <label>
        Project
        <input role="combobox" aria-label="Project" aria-expanded={open} aria-controls="project-options" autoComplete="off"
          value={open ? text : project + (current?.name && current.name !== project ? ` (${current.name})` : "")}
          placeholder={project || "Type a project ID"}
          onFocus={() => { setOpen(true); setText(""); setActive(0); }}
          onBlur={() => setOpen(false)}
          onChange={(e) => { setText(e.target.value); setActive(0); setOpen(true); }}
          onKeyDown={key} />
      </label>
      {open && (
        <div className="project-options" onMouseDown={(e) => e.preventDefault()}>
          <ul id="project-options" role="listbox" aria-label="Projects" className="picker-list short">
            {shown.map((p, i) => (
              <li key={p.id} role="option" aria-selected={p.id === project}>
                <button type="button" tabIndex={-1} className={`picker-row${i === active ? " chosen" : ""}`}
                  onMouseEnter={() => setActive(i)} onClick={() => choose(p.id)}>
                  <span className="picker-name">{p.id}</span>
                  {p.name && p.name !== p.id && <span className="muted small">{p.name}</span>}
                  {p.source && <span className="source-badge">Source</span>}
                </button>
              </li>
            ))}
            {canUseTyped && (
              <li role="option" aria-selected={false}>
                <button type="button" tabIndex={-1} className="picker-row" onClick={() => choose(typed)}>
                  Use project <strong>{typed}</strong>
                </button>
              </li>
            )}
          </ul>
          <p className="muted small picker-status">
            {projects.items === null ? "Loading projects…"
              : typed ? `${found.length.toLocaleString()} of ${all.length.toLocaleString()} projects match`
                : `${all.length.toLocaleString()} project${all.length === 1 ? "" : "s"}`}
            {projects.loading && projects.items !== null && ", loading more…"}
            {found.length > PROJECTS_SHOWN && ` · showing ${PROJECTS_SHOWN}, type to narrow`}
            {" · "}You can also type the ID of a project that is not listed.
          </p>
          {projects.error && <p className="picker-error" role="status">{projects.error}</p>}
        </div>
      )}
    </div>
  );
}

/** Tables picked in one BigQuery data set. latest: read only the newest partition of those partitioned by time. */
type Chosen = { dataset: string; tables: string[]; latest: boolean };
const NONE: Chosen = { dataset: "", tables: [], latest: false };

function DatasetPicker({ project, chosen, onChoose }: {
  project: string;
  chosen: Chosen;
  onChoose: (c: Chosen) => void;
}) {
  const [filter, setFilter] = useState("");
  const datasets = usePaged(project ? (t) => api.sourceDatasets(project, t) : null, project);
  const dataset = chosen.dataset;
  const tables = usePaged<SourceTable>(dataset ? (t) => api.sourceTables(dataset, t) : null, dataset);

  useEffect(() => setFilter(""), [dataset, project]);

  if (!dataset) {
    const found = (datasets.items ?? []).filter((d) => matches(d.id.split(".")[1], filter));
    return (
      <div className="picker">
        <input aria-label="Filter data sets" placeholder="Filter data sets" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
        <ul className="picker-list" aria-label="BigQuery data sets">
          {found.slice(0, SHOW).map((d) => (
            <li key={d.id}>
              <button type="button" className="picker-row" onClick={() => onChoose({ ...NONE, dataset: d.id })}>
                <Icon name="database" />
                <span className="picker-name">{d.id.split(".")[1]}</span>
                <span className="muted small">{d.location}</span>
                <Icon name="chevron-right" />
              </button>
            </li>
          ))}
        </ul>
        <ListStatus total={datasets.items === null ? null : found.length} shown={Math.min(found.length, SHOW)} loading={datasets.loading} noun="data set" />
        {datasets.error && <p className="picker-error" role="status">{datasets.error}</p>}
      </div>
    );
  }

  const all = tables.items ?? [];
  const found = all.filter((t) => matches(t.name, filter));
  const shown = found.slice(0, SHOW);
  const choosable = shown.filter((t) => !t.registered);
  const allChosen = choosable.length > 0 && choosable.every((t) => chosen.tables.includes(t.id));
  const partitioned = all.some((t) => t.partitioned_by && chosen.tables.includes(t.id));
  const toggle = (id: string) => onChoose({
    ...chosen,
    tables: chosen.tables.includes(id) ? chosen.tables.filter((x) => x !== id) : [...chosen.tables, id],
  });
  const toggleAll = () => {
    const ids = choosable.map((t) => t.id);
    onChoose({
      ...chosen,
      tables: allChosen ? chosen.tables.filter((x) => !ids.includes(x)) : [...new Set([...chosen.tables, ...ids])],
    });
  };
  return (
    <div className="picker">
      <div className="picker-path">
        <button type="button" className="link-btn" onClick={() => onChoose(NONE)}>
          <Icon name="chevron-left" /> Data sets
        </button>
        <strong>{dataset.split(".")[1]}</strong>
      </div>
      <input aria-label="Filter tables" placeholder="Filter tables" value={filter} onChange={(e) => setFilter(e.target.value)} autoFocus />
      <label className="inline picker-all">
        <input type="checkbox" checked={allChosen} disabled={!choosable.length} onChange={toggleAll} />
        {filter ? "Select all matching tables" : "Select all tables"}
      </label>
      <ul className="picker-list" aria-label="Tables and views">
        {shown.map((t) => (
          <li key={t.id}>
            <label className="inline picker-row">
              <input type="checkbox" checked={t.registered || chosen.tables.includes(t.id)} disabled={t.registered} onChange={() => toggle(t.id)} />
              <span className="picker-name">{t.name}</span>
              {t.type && t.type !== "table" && <span className="muted small">{t.type}</span>}
              {t.partitioned_by && <span className="muted small">partitioned by {t.partitioned_by}</span>}
              {t.registered && <span className="pill">In Library</span>}
            </label>
          </li>
        ))}
      </ul>
      <ListStatus total={tables.items === null ? null : found.length} shown={shown.length} loading={tables.loading} noun="table" />
      {partitioned && (
        <label className="inline picker-latest">
          <input type="checkbox" checked={chosen.latest} onChange={(e) => onChoose({ ...chosen, latest: e.target.checked })} />
          <span>Read only the latest partition <span className="muted small">For tables that hold a full copy of their data for each day.</span></span>
        </label>
      )}
      {tables.error && <p className="picker-error" role="status">{tables.error}</p>}
    </div>
  );
}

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
        <ul className="picker-list short" aria-label="Buckets">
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
      <ul className="picker-list short" aria-label="Files and folders">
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

export default function AddDataDialog({ onClose, onAdded }: { onClose: () => void; onAdded: () => void }) {
  const [mode, setMode] = useState<Mode>("dataset");
  const projects = usePaged<SourceProject>(async (t) => {
    const page = await api.sourceProjectList(t);
    if (page.error) setProjectNote(page.error);
    return page;
  }, "projects");
  const [projectNote, setProjectNote] = useState("");
  const [project, setProject] = useState("");
  const [chosen, setChosen] = useState<Chosen>(NONE);
  const [table, setTable] = useState("");
  const [tableLatest, setTableLatest] = useState(false);
  const [files, setFiles] = useState<Files>({ uri: "", format: "parquet", name: "", location: "EU", description: "" });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Start on the first configured project once the list arrives.
  useEffect(() => {
    if (!project && projects.items?.length) setProject(projects.items[0].id);
  }, [project, projects.items]);

  useEffect(() => setChosen(NONE), [project]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (mode === "upload") return; // the upload wizard has its own buttons
    setBusy(true);
    setError("");
    try {
      if (mode === "dataset") {
        if (!chosen.tables.length) throw new Error("Choose a data set, then the tables to add");
        await api.scan(chosen.dataset, chosen.tables, chosen.latest);
      }
      if (mode === "table") await api.registerTable(table, tableLatest);
      if (mode === "files") await api.registerFiles(files);
      onAdded();
      onClose();
    } catch (err) {
      setError(message(err));
    } finally {
      setBusy(false);
    }
  }

  const n = chosen.tables.length;
  const label = busy ? "Adding…" : mode === "dataset" ? (n ? `Add ${n} table${n === 1 ? "" : "s"}` : "Add") : "Add";
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <form className={`modal add-data${mode === "upload" ? " wide" : ""}`} role="dialog" aria-label="Add data" onClick={(e) => e.stopPropagation()} onSubmit={submit}>
        <div className="modal-head">
          <h3>Add data</h3>
          <button type="button" className="icon-btn" onClick={onClose} aria-label="Close"><Icon name="close" /></button>
        </div>
        <div className="segmented" role="tablist">
          {(["dataset", "table", "files", "upload"] as Mode[]).map((m) => (
            <button type="button" key={m} role="tab" aria-selected={mode === m} className={mode === m ? "active" : ""} onClick={() => { setMode(m); setError(""); }}>
              {m === "dataset" ? "BigQuery dataset" : m === "table" ? "BigQuery table" : m === "files" ? "Cloud Storage files" : "File upload"}
            </button>
          ))}
        </div>

        {mode === "upload" && <UploadWizard onAdded={onAdded} onClose={onClose} />}
        {(mode === "dataset" || mode === "files") && (
          <ProjectPicker projects={{ ...projects, error: projects.error || projectNote }} project={project} onChoose={setProject} />
        )}
        {mode === "dataset" && (
          project
            ? <DatasetPicker project={project} chosen={chosen} onChoose={setChosen} />
            : <p className="muted small">{projects.items === null ? "Loading projects…" : "Type a project ID above."}</p>
        )}
        {mode === "table" && (
          <>
            <label>
              Table or view ID
              <input value={table} onChange={(e) => setTable(e.target.value)} placeholder="project.dataset.table" required />
            </label>
            <label className="inline picker-latest">
              <input type="checkbox" checked={tableLatest} onChange={(e) => setTableLatest(e.target.checked)} />
              <span>If partitioned by time, read only the latest partition</span>
            </label>
          </>
        )}
        {mode === "files" && (
          <>
            {project && <BucketBrowser project={project} selected={files.uri} onPick={(f) => setFiles((old) => ({ ...old, ...Object.fromEntries(Object.entries(f).filter(([, v]) => v)) }))} />}
            <label>
              GCS URI (wildcards allowed; for Iceberg, the metadata JSON file)
              <input value={files.uri} onChange={(e) => setFiles({ ...files, uri: e.target.value })} placeholder="gs://bucket/path/*.parquet" required />
            </label>
            <div className="row">
              <label>
                Name
                <input value={files.name} onChange={(e) => setFiles({ ...files, name: e.target.value })} required />
              </label>
              <label className="narrow">
                Format
                <select value={files.format} onChange={(e) => setFiles({ ...files, format: e.target.value })}>
                  {["csv", "json", "parquet", "orc", "avro", "iceberg"].map((f) => <option key={f}>{f}</option>)}
                </select>
              </label>
              <label className="narrow">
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
        {mode !== "upload" && <>
        {error && <p className="error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={onClose}>Cancel</button>
          <button type="submit" className="btn primary" disabled={busy || (mode === "dataset" && !n)}>{label}</button>
        </div>
        <p className="muted small">Wayfinder samples and profiles each data set after it is added. Large tables take a minute or two.</p>
        </>}
      </form>
    </div>
  );
}
