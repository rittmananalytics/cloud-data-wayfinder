import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api, SourceProject } from "../api";
import Icon from "../components/Icon";
import { PageHead } from "../components/ui";
import AddBigQuery from "../library/AddBigQuery";
import AddStorage from "../library/AddStorage";
import AddUpload from "../library/AddUpload";
import { usePaged } from "../library/pickers";

export interface AddProps { onAdded: () => void; onCancel: () => void }
export interface Projects {
  projects: { items: SourceProject[] | null; loading: boolean; error: string };
  project: string;
  onProject: (id: string) => void;
}

const PLACES = [
  { id: "bigquery", icon: "database", name: "BigQuery", note: "Tables and views" },
  { id: "storage", icon: "folder", name: "Cloud Storage", note: "CSV, JSON, Parquet, ORC, Avro, Iceberg" },
  { id: "computer", icon: "upload", name: "This computer", note: "Excel, CSV, TSV, ZIP" },
];

export default function AddDataPage() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [note, setNote] = useState("");
  const [project, setProject] = useState("");
  const projects = usePaged<SourceProject>(async (t) => {
    const page = await api.sourceProjectList(t);
    if (page.error) setNote(page.error);
    return page;
  }, "projects");
  const from = PLACES.find((p) => p.id === params.get("from"))?.id ?? "bigquery";

  // Start on the first configured project once the list arrives.
  useEffect(() => {
    if (!project && projects.items?.length) setProject(projects.items[0].id);
  }, [project, projects.items]);

  const back = () => navigate("/");
  // Nobody has opened new data yet, so it is not in the groups the Library opens on.
  const added = () => navigate("/?view=all&sort=updated");
  const source = { projects: { ...projects, error: projects.error || note }, project, onProject: setProject, onAdded: added, onCancel: back };

  return (
    <>
      <PageHead title="Add data" left={<Link to="/" className="btn icon" aria-label="Back to the Library"><Icon name="back" size={16} /></Link>} />
      <div className="add-page">
        <div className="add-places">
          <h2 className="small-title" id="add-where">Where is it?</h2>
          <div className="places" role="tablist" aria-labelledby="add-where" aria-orientation="vertical">
          {PLACES.map((p) => (
            <button key={p.id} type="button" role="tab" aria-selected={p.id === from} className={`place${p.id === from ? " active" : ""}`}
              onClick={() => setParams({ from: p.id }, { replace: true })}>
              <Icon name={p.icon} size={18} />
              <span><strong>{p.name}</strong><span className="muted small">{p.note}</span></span>
            </button>
          ))}
          </div>
        </div>
        {from === "bigquery" && <AddBigQuery {...source} />}
        {from === "storage" && <AddStorage {...source} />}
        {from === "computer" && <AddUpload onAdded={added} onCancel={back} />}
      </div>
    </>
  );
}
