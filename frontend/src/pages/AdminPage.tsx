import { FormEvent, useEffect, useState } from "react";
import { api, AdminSettings, AdminUser } from "../api";
import { useSession } from "../auth/session";

export default function AdminPage() {
  const { auth, user } = useSession();
  const [data, setData] = useState<AdminSettings | null>(null);
  const [values, setValues] = useState<Record<string, string>>({});
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");

  function load(d: AdminSettings) {
    setData(d);
    setValues(Object.fromEntries(d.settings.map((s) => [s.key, s.value])));
  }

  useEffect(() => {
    if (user?.role !== "admin") return;
    api.adminSettings().then(load).catch((e) => setError(e.message));
    api.adminUsers().then(setUsers).catch((e) => setError(e.message));
  }, [user]);

  if (user?.role !== "admin") return <p className="page-error">Only administrators can see this page.</p>;

  async function save(e: FormEvent) {
    e.preventDefault();
    if (!data) return;
    const changed: Record<string, string> = {};
    for (const s of data.settings) if (values[s.key] !== s.value) changed[s.key] = values[s.key];
    if (!Object.keys(changed).length) return setMessage("No changes to save.");
    setError("");
    try {
      load(await api.saveAdminSettings(changed));
      setMessage("Settings saved. They apply to every user from now on.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function reset(key: string) {
    try {
      load(await api.saveAdminSettings({ [key]: null }));
      setMessage("Setting reset to the installation default.");
    } catch (err) {
      setError((err as Error).message);
    }
  }

  async function update(id: number, patch: { role?: "admin" | "user"; disabled?: boolean }) {
    setError("");
    try {
      setUsers(await api.updateUser(id, patch));
    } catch (err) {
      setError((err as Error).message);
    }
  }

  return (
    <div className="admin">
      <h2>Administration</h2>
      {error && <p className="error" role="alert">{error}</p>}
      {message && <p className="notice">{message}</p>}
      {data && (
        <dl className="admin-info">
          <dt>Sign-in</dt><dd>{data.info.auth === "google" ? "Google accounts" : "None (single local user)"}</dd>
          <dt>Warehouse</dt><dd>{data.info.warehouse === "local" ? "Local (DuckDB)" : "BigQuery"}</dd>
          <dt>Metadata database</dt><dd>{data.info.database}</dd>
          <dt>Language model</dt>
          <dd>{data.llm.provider
            ? `${data.llm.provider === "vertex" ? "Claude on Vertex AI" : data.llm.provider === "anthropic" ? "Claude API" : data.llm.provider}, ${data.llm.model}${data.llm.enabled ? "" : ` (not working: ${data.llm.problem})`}`
            : "Off"}</dd>
          {data.info.public_url && (<><dt>Address</dt><dd>{data.info.public_url}</dd></>)}
          {data.info.admin_emails.length > 0 && (
            <><dt>Fixed administrators</dt><dd>{data.info.admin_emails.join(", ")}</dd></>
          )}
        </dl>
      )}

      <section className="admin-section">
        <h3>Google Cloud settings</h3>
        <p className="muted">Values saved here replace the installation's environment settings.
          Each user's queries run with their own Google access, billed to the GCP project.</p>
        {data && (
          <form onSubmit={save} className="admin-form" aria-label="Google Cloud settings">
            {data.settings.map((s) => (
              <label key={s.key} className="admin-row">
                <span>{s.label}</span>
                <input name={s.key} value={values[s.key] ?? ""}
                  placeholder={s.default || "Not set"}
                  onChange={(e) => setValues({ ...values, [s.key]: e.target.value })} />
                {s.saved ? (
                  <button type="button" className="link small-link" onClick={() => reset(s.key)}
                    title={`Installation default: ${s.default || "not set"}`}>Use default</button>
                ) : <span className="muted small-link">Default</span>}
              </label>
            ))}
            <div><button className="btn primary" type="submit">Save settings</button></div>
          </form>
        )}
      </section>

      <section className="admin-section">
        <h3>Users</h3>
        {auth !== "google" && (
          <p className="muted">Sign-in is off, so there is one local user. Set WAYFINDER_AUTH=google
            to let people sign in with their Google accounts.</p>
        )}
        <table className="grid admin-users">
          <thead>
            <tr><th>Email</th><th>Name</th><th>Role</th><th>Last sign-in</th><th>Status</th></tr>
          </thead>
          <tbody>
            {users.map((u) => (
              <tr key={u.id}>
                <td>{u.email}</td>
                <td>{u.name}</td>
                <td>
                  <select aria-label={`Role for ${u.email}`} value={u.role}
                    onChange={(e) => update(u.id, { role: e.target.value as "admin" | "user" })}>
                    <option value="admin">Administrator</option>
                    <option value="user">User</option>
                  </select>
                </td>
                <td>{u.last_login ? new Date(u.last_login).toLocaleString() : ""}</td>
                <td>
                  {u.id === user.id ? <span className="muted">You</span> : (
                    <button className="btn small" onClick={() => update(u.id, { disabled: !u.disabled })}>
                      {u.disabled ? "Enable" : "Disable"}
                    </button>
                  )}
                  {u.disabled && <span className="muted"> Disabled</span>}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>
    </div>
  );
}
