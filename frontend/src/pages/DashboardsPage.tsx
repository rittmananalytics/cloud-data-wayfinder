import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { api, PinKind, plural, PreviewBlock, Project, SharedProject } from "../api";
import { formatAgo } from "../analyze/format";
import { useSession } from "../auth/session";
import Avatar from "../components/Avatar";
import Icon from "../components/Icon";
import { MenuItem, PageHead, Popover, Seg, usePopClose } from "../components/ui";
import NewDashboardDialog from "../dashboards/NewDashboardDialog";
import Preview from "../dashboards/Preview";
import { useWorkspace } from "../workspace";

type Whose = "all" | "yours" | "shared";

interface Card {
  kind: Extract<PinKind, "project" | "shared">;
  ref: string;
  to: string;
  name: string;
  about: string;
  blocks: PreviewBlock[];
  updated: string;
  owner: string | null;
  datasets: { id: string; name: string }[];
}

const list = (names: string[]) => (names.length < 2 ? names[0] ?? "" : names.length > 3 ? `${names.slice(0, 2).join(", ")} and ${names.length - 2} more` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`);

function fromProject(p: Project): Card {
  const from = list(p.datasets.map((d) => d.name));
  return {
    kind: "project", ref: String(p.id), to: `/dashboards/${p.id}`, name: p.name, blocks: p.preview ?? [], updated: p.updated_at, owner: null, datasets: p.datasets,
    about: p.description || `${plural(p.page_count ?? 0, "page")}${from ? `, from ${from}` : ", no data yet"}`,
  };
}
function fromShared(p: SharedProject): Card {
  return {
    kind: "shared", ref: String(p.share_id), to: `/shared/${p.share_id}`, name: p.name, blocks: p.preview ?? [], updated: p.updated_at,
    owner: p.owner_name || p.owner_email, datasets: [], about: p.description || `${plural(p.page_count, "page")}, from ${plural(p.dataset_count, "data set")}`,
  };
}

function DatasetChoices({ options, value, onChange }: { options: { id: string; name: string }[]; value: string; onChange: (id: string) => void }) {
  const close = usePopClose();
  return (
    <>
      {options.map((d) => (
        <button key={d.id} type="button" role="menuitemradio" aria-checked={d.id === value} className={`menu-item${d.id === value ? " chosen" : ""}`}
          onClick={() => { close(); onChange(d.id === value ? "" : d.id); }}>
          {d.id === value ? <Icon name="check" size={15} /> : <span className="tick-space" />}<span>{d.name}</span>
        </button>
      ))}
    </>
  );
}

export default function DashboardsPage() {
  const [params, setParams] = useSearchParams();
  const { auth, user } = useSession();
  const { isPinned, togglePin } = useWorkspace();
  const [own, setOwn] = useState<Project[] | null>(null);
  const [shared, setShared] = useState<SharedProject[]>([]);
  const [error, setError] = useState("");
  const [text, setText] = useState("");
  const dataset = params.get("dataset") ?? "";
  const whose = (["yours", "shared"].includes(params.get("show") ?? "") ? params.get("show") : "all") as Whose;
  const [creating, setCreating] = useState(params.get("new") === "1");

  const load = useCallback(() => { api.projects().then(setOwn).catch((e) => setError(String(e.message ?? e))); }, []);
  useEffect(load, [load]);
  useEffect(() => { if (auth === "google") api.sharedWithMe().then(setShared).catch(() => undefined); }, [auth]);
  useEffect(() => { if (params.get("new") === "1") setCreating(true); }, [params]);

  const set = (key: string, value: string) => setParams((old) => {
    const p = new URLSearchParams(old);
    if (value) p.set(key, value); else p.delete(key);
    return p;
  }, { replace: true });

  const cards = useMemo(() => [...(own ?? []).map(fromProject), ...shared.map(fromShared)].sort((a, b) => b.updated.localeCompare(a.updated)), [own, shared]);
  const options = useMemo(() => [...new Map((own ?? []).flatMap((p) => p.datasets.map((d) => [d.id, { id: d.id, name: d.name }] as const))).values()].sort((a, b) => a.name.localeCompare(b.name)), [own]);
  const q = text.trim().toLowerCase();
  const items = cards.filter((c) => (whose === "all" || (whose === "yours") === !c.owner)
    && (!dataset || c.datasets.some((d) => d.id === dataset))
    && (!q || c.name.toLowerCase().includes(q) || c.datasets.some((d) => d.name.toLowerCase().includes(q))));

  async function remove(c: Card) {
    if (!window.confirm(`Delete the dashboard "${c.name}" and all its pages? The data sets stay in the Library.`)) return;
    await api.deleteProject(Number(c.ref)).then(load).catch((e) => setError(String(e.message ?? e)));
  }

  return (
    <>
      <PageHead title="Dashboards" sub={own ? plural(cards.length, "dashboard") : ""} below={
        <div className="filter-row">
          <label className="field-box library-filter">
            <Icon name="search" size={15} />
            <input value={text} onChange={(e) => setText(e.target.value)} placeholder="Filter by name or data set" aria-label="Filter dashboards" />
          </label>
          {(options.length > 1 || dataset) && (
            <Popover role="menu" className={`btn drop${dataset ? " on" : ""}`} panelLabel="Data set" button={
              <><span className="drop-text">{dataset ? `Data set: ${options.find((d) => d.id === dataset)?.name ?? dataset}` : "Data set"}</span><Icon name="chevron" size={14} /></>}>
              <DatasetChoices options={options} value={dataset} onChange={(id) => set("dataset", id)} />
            </Popover>
          )}
          <span className="spacer" />
          {auth === "google" && (
            <Seg<Whose> label="Show" value={whose} onChange={(v) => set("show", v === "all" ? "" : v)}
              items={[{ id: "all", label: "All" }, { id: "yours", label: "Yours" }, { id: "shared", label: "Shared with you" }]} />
          )}
        </div>
      }>
        <button type="button" className="btn primary" onClick={() => setCreating(true)}><Icon name="plus" size={16} />New dashboard</button>
      </PageHead>
      <div className="page-body">
        {error && <p className="inline-error" role="alert">{error}</p>}
        {own && !items.length && (
          <div className="empty panel">
            {cards.length ? <p>{whose === "shared" && !shared.length ? "Nobody has shared a dashboard with you yet." : "No dashboards match."}</p> : (
              <>
                <p>A dashboard shows charts, tables and maps from one or more data sets, on one or more pages.</p>
                <button type="button" className="btn primary" onClick={() => setCreating(true)}>Create your first dashboard</button>
              </>
            )}
          </div>
        )}
        <ul className="cards" aria-label="Dashboards">
          {items.map((c) => {
            const pinned = isPinned(c.kind, c.ref);
            return (
              <li key={`${c.kind}${c.ref}`} className="panel card">
                <Link to={c.to} aria-label={c.name} className="card-main">
                  <Preview blocks={c.blocks} />
                  <h2 title={c.name}>{c.name}</h2>
                  <p className="muted small" title={c.about}>{c.about}</p>
                </Link>
                <div className="card-foot">
                  {(user || c.owner) && <Avatar name={c.owner ?? (user?.name || user?.email || "")} picture={c.owner ? null : user?.picture} me={!c.owner} />}
                  <span className="muted small">{c.owner ? `Shared by ${c.owner}` : user ? "You" : ""}</span>
                  <span className="spacer" />
                  {pinned && <span className="accent" title="Pinned"><Icon name="tack" size={14} /></span>}
                  <span className="muted small">{formatAgo(c.updated)}</span>
                  <Popover className="icon-btn" role="menu" align="right" label={`More for ${c.name}`} button={<Icon name="more" size={17} />}>
                    <MenuItem icon="tack" onClick={() => togglePin(c.kind, c.ref)}>{pinned ? "Unpin" : "Pin to the menu"}</MenuItem>
                    {!c.owner && <MenuItem icon="trash" danger onClick={() => remove(c)}>Delete</MenuItem>}
                  </Popover>
                </div>
              </li>
            );
          })}
        </ul>
      </div>
      {creating && <NewDashboardDialog initialDataset={dataset} onClose={() => { setCreating(false); set("new", ""); }} />}
    </>
  );
}
