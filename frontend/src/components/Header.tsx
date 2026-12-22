import { useEffect, useRef, useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { api } from "../api";
import { useSession } from "../auth/session";
import Icon from "./Icon";
import Logo from "./Logo";
import { helpPageFor } from "../help";
import SearchSuggest from "./SearchSuggest";

export default function Header() {
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const { auth, user, mcp_url } = useSession();
  const { pathname } = useLocation();

  useEffect(() => {
    if (!menu) return;
    const close = (e: MouseEvent) => {
      if (!menuRef.current?.contains(e.target as Node)) setMenu(false);
    };
    document.addEventListener("mousedown", close);
    return () => document.removeEventListener("mousedown", close);
  }, [menu]);

  async function signOut() {
    await api.logout();
    window.location.href = "/";
  }

  return (
    <header className="header">
      <Link to="/" className="brand" aria-label="Cloud Data Wayfinder home">
        <Logo size={24} reversed />
      </Link>
      <SearchSuggest />
      <nav className="header-icons">
        {user?.role === "admin" && (
          <Link to="/admin" aria-label="Administration" title="Administration"><Icon name="gear" /></Link>
        )}
        <Link to={helpPageFor(pathname)} aria-label="Help" title="User guide"><Icon name="help" /></Link>
        <div className="user-menu" ref={menuRef}>
          <button aria-label="User" title={user?.email ?? "User"} aria-expanded={menu}
            onClick={() => setMenu((m) => !m)}>
            {user?.picture ? <img className="avatar" src={user.picture} alt="" referrerPolicy="no-referrer" />
              : <Icon name="user" />}
          </button>
          {menu && user && (
            <div className="menu user-menu-panel" role="menu">
              <div className="user-menu-who">
                <strong>{user.name || user.email}</strong>
                {auth === "google" && <span className="muted">{user.email}</span>}
                <span className="muted">{user.role === "admin" ? "Administrator" : "User"}</span>
              </div>
              {mcp_url && <Link role="menuitem" to="/assistants" onClick={() => setMenu(false)}>AI assistants</Link>}
              {user.role === "admin" && (
                <Link role="menuitem" to="/admin" onClick={() => setMenu(false)}>Administration</Link>
              )}
              {auth === "google" && <button role="menuitem" onClick={signOut}>Sign out</button>}
            </div>
          )}
        </div>
      </nav>
    </header>
  );
}
