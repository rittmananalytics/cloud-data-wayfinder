import { Link, useLocation } from "react-router-dom";
import { api, Pin } from "../api";
import { useSession } from "../auth/session";
import { helpPageFor } from "../help";
import { useWorkspace } from "../workspace";
import Avatar from "./Avatar";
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

export default function Nav({ onSearch }: { onSearch: () => void }) {
  const { auth, user, mcp_url } = useSession();
  const { pins } = useWorkspace();
  const { pathname } = useLocation();
  const mac = /Mac|iPhone|iPad/.test(navigator.platform);

  async function signOut() {
    await api.logout();
    window.location.href = "/";
  }

  const link = (to: string, name: string, icon: string, active: boolean) => (
    <Link key={name} to={to} title={name} aria-label={name} className={`nav-icon${active ? " active" : ""}`} aria-current={active ? "page" : undefined}><Icon name={icon} size={19} /></Link>
  );

  return (
    <header className="nav">
      <Link to="/" className="brand" aria-label="Cloud Data Wayfinder home"><Logo size={23} bg="#F1F2F8" /></Link>
      <nav className="nav-tabs" aria-label="Main">
        {MODULES.map((m) => {
          const active = m.at.test(pathname);
          return (
            <Link key={m.name} to={m.to} title={m.name} className={`nav-tab${active ? " active" : ""}`} aria-current={active ? "page" : undefined}>
              <Icon name={m.icon} size={17} /><span>{m.name}</span>
            </Link>
          );
        })}
      </nav>
      <div className="nav-fill" />
      <button type="button" className="nav-search" onClick={onSearch} aria-label="Search or ask">
        <Icon name="search" size={15} /><span>Search or ask</span><kbd>{mac ? "⌘K" : "Ctrl K"}</kbd>
      </button>
      {pins.length > 0 && (
        <Popover className="nav-icon" role="menu" align="right" label="Pinned" title="Pinned" button={<Icon name="tack" size={19} />}>
          <p className="menu-title">Pinned</p>
          {pins.map((p) => <MenuItem key={`${p.kind}:${p.ref}`} icon={PIN_ICONS[p.kind]} to={pinPath(p)}>{p.name}</MenuItem>)}
        </Popover>
      )}
      {link(helpPageFor(pathname), "User guide", "help", pathname.startsWith("/help"))}
      {user?.role === "admin" && link("/admin", "Administration", "gear", pathname.startsWith("/admin"))}
      {user && (
        <Popover className="nav-user" role="menu" align="right" label="Your account" title={user.name || user.email} button={<Avatar name={user.name || user.email} picture={user.picture} me />}>
          <div className="user-menu-who">
            <strong>{user.name || user.email}</strong>
            {auth === "google" && <span className="muted">{user.email}</span>}
            <span className="muted">{user.role === "admin" ? "Administrator" : "User"}</span>
          </div>
          {mcp_url && <MenuItem icon="link" to="/assistants">AI assistants</MenuItem>}
          {auth === "google" && <MenuItem icon="arrow" onClick={signOut}>Sign out</MenuItem>}
        </Popover>
      )}
    </header>
  );
}
