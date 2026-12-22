import { ReactNode, useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "../api";

export type MainTab = "datasets" | "wrangles" | "dashboards" | "flows";
export type TabCounts = Partial<Record<MainTab, number>>;

const TABS: [MainTab, string, string][] = [
  ["datasets", "Library", "/"], ["wrangles", "Wrangles", "/wrangles"], ["dashboards", "Dashboards", "/dashboards"], ["flows", "Flows", "/flows"],
];

/** The tabs of the Library, with how many of each thing there are. ``children`` go after them, on the same line. */
export default function MainTabs({ active, counts, onOpen, children }: {
  active: MainTab; counts: TabCounts; onOpen?: () => void; children?: ReactNode;
}) {
  const navigate = useNavigate();
  return (
    <div className="catalog-tabs">
      {TABS.map(([tab, label, to]) => (
        <button key={tab} className={`catalog-tab${active === tab ? " active" : ""}`} onClick={() => { navigate(to); onOpen?.(); }}>
          {label} <span className="big">{counts[tab] ?? "…"}</span>
        </button>
      ))}
      {children}
    </div>
  );
}

/** The counts, for a page that does not load the lists itself. */
export function useTabCounts(): TabCounts {
  const [counts, setCounts] = useState<TabCounts>({});
  useEffect(() => {
    let live = true;
    const set = (tab: MainTab, n: Promise<number>) =>
      n.then((v) => live && setCounts((c) => ({ ...c, [tab]: v }))).catch(() => undefined);
    set("datasets", api.search({}).then((r) => r.total));
    set("wrangles", api.wrangles().then((r) => r.length));
    set("dashboards", api.projects().then((r) => r.length));
    set("flows", api.flows().then((r) => r.length));
    return () => { live = false; };
  }, []);
  return counts;
}
