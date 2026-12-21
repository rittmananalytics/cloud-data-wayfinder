import { useEffect, useState } from "react";
import { api, Dataset, formatCount } from "../api";
import { datasetIcon } from "../library/source";
import Icon from "./Icon";
import { MenuItem, Popover } from "./ui";

function Choices({ id, module }: { id: string; module: string }) {
  const [items, setItems] = useState<Dataset[] | null>(null);
  const [q, setQ] = useState("");
  useEffect(() => { api.search({ sort: "updated" }).then((r) => setItems(r.items)).catch(() => setItems([])); }, []);
  const shown = (items ?? []).filter((d) => d.name.toLowerCase().includes(q.trim().toLowerCase()));
  return (
    <div className="switcher">
      <label className="field-box"><Icon name="search" size={15} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Find a data set" aria-label="Find a data set" /></label>
      <div className="switcher-list">
        {shown.slice(0, 50).map((d) => (
          <MenuItem key={d.id} icon={datasetIcon(d)} to={`/datasets/${encodeURIComponent(d.id)}/${module}`}
            end={d.id === id ? <Icon name="check" size={15} /> : formatCount(d.num_rows)}>{d.name}</MenuItem>
        ))}
        {items && !shown.length && <p className="muted small column-list-empty">No data sets match.</p>}
      </div>
      <hr className="menu-sep" />
      <MenuItem icon="library" to={`/?ds=${encodeURIComponent(id)}`}>Show details in the Library</MenuItem>
    </div>
  );
}

/** The data set's name as a page title, which opens a list to change to another. */
export default function DatasetSwitcher({ id, name, module }: { id: string; name: string; module: "analyze" | "wrangle" }) {
  return (
    <Popover className="title-btn" width={340} panelLabel="Change data set" title="Change data set" button={<><span>{name}</span><Icon name="chevron" size={17} /></>}>
      <Choices id={id} module={module} />
    </Popover>
  );
}
