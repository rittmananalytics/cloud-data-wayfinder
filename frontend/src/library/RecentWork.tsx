import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Work, workspace } from "../api";
import { Bars } from "../analyze/Spark";
import Icon from "../components/Icon";

const KINDS: Record<Work["module"], { icon: string; text: string }> = {
  analyze: { icon: "trend", text: "Analyze" },
  wrangle: { icon: "route", text: "Wrangle" },
  project: { icon: "dashboard", text: "Dashboard" },
  shared: { icon: "users", text: "Shared dashboard" },
};

/** The last three things the user worked on, each opening where they stopped. */
export default function RecentWork() {
  const [items, setItems] = useState<Work[]>([]);
  useEffect(() => { workspace.recent(3).then(setItems).catch(() => undefined); }, []);
  if (!items.length) return null;
  return (
    <section aria-labelledby="recent-work">
      <h2 className="section-title" id="recent-work">Pick up where you left off</h2>
      <div className="recent-work">
        {items.map((w) => (
          <Link key={`${w.module}:${w.ref}`} to={w.path} className="panel recent-item">
            <div>
              <strong><Icon name={KINDS[w.module].icon} size={16} /><span>{w.name}</span></strong>
              <span className="muted small">{KINDS[w.module].text}{w.detail && `, ${w.detail}`}</span>
            </div>
            {w.shape.length > 0 && <Bars counts={w.shape} width={104} height={34} />}
          </Link>
        ))}
      </div>
    </section>
  );
}
