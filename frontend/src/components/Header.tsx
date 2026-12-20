import { FormEvent, useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { api } from "../api";
import { useSession } from "../auth/session";
import Icon from "./Icon";
import Logo from "./Logo";

export default function Header() {
  const [q, setQ] = useState("");
  const [menu, setMenu] = useState(false);
  const menuRef = useRef<HTMLDivElement>(null);
  const navigate = useNavigate();
  const { auth, user } = useSession();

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

  function submit(e: FormEvent) {
    e.preventDefault();
    navigate(q ? `/?q=${encodeURIComponent(q)}` : "/");
  }

  return (
    <header className="header">
      <Link to="/" className="brand" aria-label="Cloud Data Wayfinder home">
        <Logo size={24} reversed />
      </Link>
      <form className="header-search" onSubmit={submit} role="search">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search data sets, attributes and tags"
          aria-label="Search"
        />
        <button type="submit" aria-label="Search">
          <Icon name="search" size={16} />
        </button>
      </form>
      <nav className="header-icons">
        {user?.role === "admin" && (
          <Link to="/admin" aria-label="Administration" title="Administration"><Icon name="gear" /></Link>
        )}
        <button aria-label="Help" title="Help"><Icon name="help" /></button>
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
