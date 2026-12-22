import { useEffect, useState } from "react";
import { Link, Navigate, useParams } from "react-router-dom";
import { api, ShareInfo } from "../api";
import DashboardPage from "./DashboardPage";

/** A project another user shared with this one. Requests from /shared/<id> name the share (see api.ts). */
export default function SharedDashboardPage() {
  const { shareId = "" } = useParams();
  const id = Number(shareId);
  const [info, setInfo] = useState<ShareInfo | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    setInfo(null);
    api.sharedInfo(id).then(setInfo).catch((e) => setError(String(e.message ?? e)));
  }, [id]);
  if (error) return <div className="page-message error">{error} <Link to="/dashboards">Back to the Library</Link></div>;
  if (!info) return <div className="page-message">Loading…</div>;
  if (info.role === "owner") {
    return <Navigate to={`/dashboards/${info.project_id}`} replace />;
  }
  return <DashboardPage key={id} shared={info} />;
}
