import { FormEvent, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import Icon from "./Icon";

export default function Header() {
  const [q, setQ] = useState("");
  const navigate = useNavigate();

  function submit(e: FormEvent) {
    e.preventDefault();
    navigate(q ? `/?q=${encodeURIComponent(q)}` : "/");
  }

  return (
    <header className="header">
      <Link to="/" className="brand">
        <Icon name="compass" size={22} />
        <span>Wayfinder</span>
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
        <button aria-label="Settings" title="Settings"><Icon name="gear" /></button>
        <button aria-label="Help" title="Help"><Icon name="help" /></button>
        <button aria-label="User" title="User"><Icon name="user" /></button>
      </nav>
    </header>
  );
}
