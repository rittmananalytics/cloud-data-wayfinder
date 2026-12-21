import { Link, useLocation } from "react-router-dom";
import { api, Pin } from "../api";
import { useSession } from "../auth/session";
import { helpPageFor } from "../help";
import { useWorkspace } from "../workspace";
import Contours from "./Contours";
import Icon from "./Icon";
import Logo from "./Logo";
import { MenuItem, Popover } from "./ui";

const MODULES = [
  { to: "/", name: "Library", icon: "library", at: /^\/$|^\/add/ },
  { to: "/analyze", name: "Analyze", icon: "trend", at: /^\/(datasets\/[^/]+\/)?analyze/ },
  { to: "/wrangle", name: "Wrangle", icon: "route", at: /^\/(datasets\/[^/]+\/)?wrangle/ },
  { to: "/dashboards", name: "Dashboards", icon: "dashboard", at: /^\/(dashboards|shared)/ },
];

const PIN_ICONS = { dataset: "table", project: "dashboard", shared: "users" };
function pinPath(p: Pin): string {
  if (p.kind === "dataset") return `/datasets/${encodeURIComponent(p.ref)}/analyze`;
  return p.kind === "project" ? `/dashboards/${p.ref}` : `/shared/${p.ref}`;
}

function initials(name: string): string {
  const words = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
}

export default function Nav({ onSearch }: { onSearch: () => void }) {
  const { auth, user } = useSession();
  const { pins } = useWorkspace();
  const { pathname } = useLocation();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);

  async function signOut() {
    await api.logout();
    window.location.href = "/";
  }

  const item = (to: string, name: string, icon: string, active: boolean) => (
    <Link key={name} to={to} title={name} className={`nav-item${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
      <Icon name={icon} /><span>{name}</span>
    </Link>
  );

  return (
    <nav className="nav" aria-label="Main">
      <svg className="contours" viewBox="0 0 230 260" aria-hidden="true"><Contours cx={72} cy={150} rings={8} /></svg>
      <Link to="/" className="brand" aria-label="Cloud Data Wayfinder home"><Logo size={23} bg="#F1F2F8" /></Link>
      <button type="button" className="nav-search" onClick={onSearch} aria-label="Search or ask">
        <Icon name="search" size={15} /><span>Search or ask</span><kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      {MODULES.map((m) => item(m.to, m.name, m.icon, m.at.test(pathname)))}
      {pins.length > 0 && (
        <>
          <h2 className="nav-heading" id="nav-pinned">Pinned</h2>
          <ul className="nav-pins" aria-labelledby="nav-pinned">
            {pins.map((p) => (
              <li key={`${p.kind}:${p.ref}`}>
                <Link className="nav-pin" to={pinPath(p)} title={p.name}><Icon name={PIN_ICONS[p.kind]} size={15} /><span>{p.name}</span></Link>
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="nav-fill" />
      {item(helpPageFor(pathname), "User guide", "help", pathname.startsWith("/help"))}
      {user?.role === "admin" && item("/admin", "Administration", "gear", pathname.startsWith("/admin"))}
      {user && (
        <Popover className="nav-user" role="menu" label="Your account" title={user.email} button={<>
          {user.picture ? <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />
            : <span className="avatar" aria-hidden="true">{initials(user.name || user.email)}</span>}
          <span>{user.name || user.email}</span>
          <Icon name="more" size={16} />
        </>}>
          <div className="user-menu-who">
            <strong>{user.name || user.email}</strong>
            {auth === "google" && <span className="muted">{user.email}</span>}
            <span className="muted">{user.role === "admin" ? "Administrator" : "User"}</span>
          </div>
          {user.role === "admin" && <MenuItem icon="gear" to="/admin">Administration</MenuItem>}
          {auth === "google" && <MenuItem icon="arrow" onClick={signOut}>Sign out</MenuItem>}
        </Popover>
      )}
    </nav>
  );
}
