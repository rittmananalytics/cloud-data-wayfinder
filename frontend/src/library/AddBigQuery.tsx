import { FormEvent, useEffect, useState } from "react";
import { api, SourceTable } from "../api";
import Icon from "../components/Icon";
import { Popover } from "../components/ui";
import type { AddProps, Projects } from "../pages/AddDataPage";
import { ListStatus, matches, message, ProjectPicker, SHOW, usePaged } from "./pickers";

const TYPES: Record<string, string> = { table: "Table", view: "View", external: "External table" };

function ById({ onAdded }: { onAdded: () => void }) {
  const [id, setId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      await api.registerTable(id.trim());
      onAdded();
    } catch (err) {
      setError(message(err));
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <label className="field">
        Table or view ID
        <input autoFocus value={id} onChange={(e) => setId(e.target.value)} placeholder="project.dataset.table" required />
      </label>
      {error && <p className="error" role="alert">{error}</p>}
      <button type="submit" className="btn primary" disabled={busy || !id.trim()}>{busy ? "Adding…" : "Add"}</button>
    </form>
  );
}

/** Add tables and views from a BigQuery dataset. */
export default function AddBigQuery({ projects, project, onProject, onAdded, onCancel }: AddProps & Projects) {
  const [dataset, setDataset] = useState("");
  const [chosen, setChosen] = useState<string[]>([]);
  const [datasetFilter, setDatasetFilter] = useState("");
  const [filter, setFilter] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const datasets = usePaged(project ? (t) => api.sourceDatasets(project, t) : null, project);
  const tables = usePaged<SourceTable>(dataset ? (t) => api.sourceTables(dataset, t) : null, dataset);

  useEffect(() => { setDataset(""); setDatasetFilter(""); }, [project]);
  useEffect(() => { setChosen([]); setFilter(""); setError(""); }, [dataset]);

  const foundDatasets = (datasets.items ?? []).filter((d) => matches(d.id.split(".")[1], datasetFilter));
  const found = (tables.items ?? []).filter((t) => matches(t.name, filter));
  const shown = found.slice(0, SHOW);
  const choosable = shown.filter((t) => !t.registered).map((t) => t.id);
  const allChosen = choosable.length > 0 && choosable.every((id) => chosen.includes(id));
  const toggle = (id: string) => setChosen(chosen.includes(id) ? chosen.filter((x) => x !== id) : [...chosen, id]);
  const toggleAll = () => setChosen(allChosen ? chosen.filter((x) => !choosable.includes(x)) : [...new Set([...chosen, ...choosable])]);

  async function add() {
    setBusy(true);
    setError("");
    try {
      await api.scan(dataset, chosen);
      onAdded();
    } catch (e) {
      setError(message(e));
      setBusy(false);
    }
  }

  const n = chosen.length;
  return (
    <section className="add-panel panel" aria-label="BigQuery">
      <div className="add-top">
        <ProjectPicker projects={projects} project={project} onChoose={onProject} />
        <span className="spacer" />
        <Popover button="Add by ID" className="btn" pad width={320} align="right" panelLabel="Add a table by its ID"><ById onAdded={onAdded} /></Popover>
        <label className="field-box add-filter">
          <Icon name="search" size={15} />
          <input aria-label="Filter tables" placeholder="Filter tables" value={filter} disabled={!dataset} onChange={(e) => setFilter(e.target.value)} />
        </label>
      </div>
      <div className="add-bigquery">
        <div className="add-datasets">
          <h2 className="small-title">Datasets</h2>
          <input aria-label="Filter datasets" placeholder="Filter datasets" value={datasetFilter} onChange={(e) => setDatasetFilter(e.target.value)} />
          <ul className="side-list" aria-label="BigQuery datasets">
            {foundDatasets.slice(0, SHOW).map((d) => (
              <li key={d.id}>
                <button type="button" className={d.id === dataset ? "active" : ""} aria-pressed={d.id === dataset} onClick={() => setDataset(d.id)}>
                  <Icon name="folder" size={16} /><span>{d.id.split(".")[1]}</span><span className="muted small">{d.location}</span>
                </button>
              </li>
            ))}
          </ul>
          {project ? <ListStatus total={datasets.items === null ? null : foundDatasets.length} shown={Math.min(foundDatasets.length, SHOW)} loading={datasets.loading} noun="dataset" />
            : <p className="muted small">{projects.items === null ? "Loading projects…" : "Type a project ID above."}</p>}
          {datasets.error && <p className="picker-error" role="status">{datasets.error}</p>}
        </div>
        <div className="add-tables">
          {!dataset ? <p className="empty">Choose a dataset to see its tables and views.</p> : (
            <>
              <table className="list" aria-label="Tables and views">
                <thead>
                  <tr>
                    <th className="tick"><input type="checkbox" checked={allChosen} disabled={!choosable.length} onChange={toggleAll}
                      aria-label={filter ? "Select all matching tables" : "Select all tables"} /></th>
                    <th>Table</th><th>Type</th><th />
                  </tr>
                </thead>
                <tbody>
                  {shown.map((t) => (
                    <tr key={t.id} className={t.registered ? "" : "clickable"} onClick={() => { if (!t.registered) toggle(t.id); }}>
                      <td className="tick">
                        {t.registered ? <Icon name="check" size={16} className="ok" />
                          : <input type="checkbox" checked={chosen.includes(t.id)} aria-label={t.name} onClick={(e) => e.stopPropagation()} onChange={() => toggle(t.id)} />}
                      </td>
                      <td>{t.name}</td>
                      <td>{TYPES[t.type] ?? t.type}</td>
                      <td>{t.registered && <span className="ok">In Library</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <ListStatus total={tables.items === null ? null : found.length} shown={shown.length} loading={tables.loading} noun="table" />
              {tables.error && <p className="picker-error" role="status">{tables.error}</p>}
            </>
          )}
        </div>
      </div>
      <div className="add-foot">
        {error ? <p className="error" role="alert">{error}</p>
          : <p className="muted">{n > 0 && `${n} ${n === 1 ? "table" : "tables"} chosen. `}Each is sampled and profiled after it is added. Large tables take a minute or two.</p>}
        <button type="button" className="btn" onClick={onCancel}>Cancel</button>
        <button type="button" className="btn primary" disabled={busy || !n} onClick={add}>
          {busy ? "Adding…" : n ? `Add ${n} data ${n === 1 ? "set" : "sets"}` : "Add data sets"}
        </button>
      </div>
    </section>
  );
}
