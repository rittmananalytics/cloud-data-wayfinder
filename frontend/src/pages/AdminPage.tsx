import { FormEvent, ReactNode, useEffect, useRef, useState } from "react";
import { api, AdminSetting, AdminSettings, AdminUser } from "../api";
import { useSession } from "../auth/session";
import Avatar from "../components/Avatar";
import CopyBox from "../components/CopyBox";
import Icon from "../components/Icon";
import { PageHead, Seg } from "../components/ui";

type Values = Record<string, string>;

interface Field {
  key: string;
  label: string;
  hint: string;
  /** Shown as a set of choices instead of a text box. */
  choices?: { id: string; label: string }[];
  empty?: string;
  /** Only shown when this is true for the values on the page. */
  when?: (v: Values) => boolean;
}

const SWITCH = [{ id: "off", label: "Off" }, { id: "on", label: "On" }];

const SECTIONS: { id: string; title: string; note: string; fields: Field[] }[] = [
  {
    id: "google-cloud", title: "Google Cloud",
    note: "Each person's queries run with their own Google access and are billed to the project below.",
    fields: [
      { key: "gcp_project", label: "Billing project", hint: "Runs and pays for queries" },
      { key: "source_projects", label: "Projects listed first in Add data", empty: "All projects",
        hint: "Separate with commas. Leave empty to list every project the person can see." },
      { key: "biglake_connection", label: "BigLake connection", empty: "Not set",
        hint: "Needed for Iceberg files. Use project.location.connection." },
    ],
  },
  {
    id: "sampling", title: "Sampling",
    note: "Charts and statistics use a sample of each table.",
    fields: [
      { key: "sample_rows", label: "Rows sampled from each table", hint: "More rows give closer results and cost more to query" },
      { key: "work_dataset_prefix", label: "Prefix for working datasets", hint: "BigQuery datasets that hold samples and file tables" },
    ],
  },
  {
    id: "publishing", title: "Publishing",
    note: "Dataform runs the steps when someone publishes a data set from Wrangle.",
    fields: [
      { key: "output_dataset_prefix", label: "Prefix for published datasets", hint: "BigQuery datasets that hold published data sets" },
      { key: "dataform_region", label: "Dataform region", hint: "For example europe-west2" },
      { key: "dataform_repository", label: "Dataform repository", hint: "Created on first use if it does not exist" },
      { key: "dataform_service_account", label: "Dataform service account", empty: "Not set", hint: "The account that runs the steps" },
    ],
  },
  {
    id: "language-model", title: "Language model",
    note: "Optional. It sees column names, types and common values, never whole rows.",
    fields: [
      { key: "llm_provider", label: "Provider", hint: "Turns on Ask, Describe a change and Suggest description",
        choices: [{ id: "", label: "Off" }, { id: "anthropic", label: "Claude API" }, { id: "vertex", label: "Vertex AI" }] },
      { key: "llm_model", label: "Model", hint: "The model's id", when: (v) => !!v.llm_provider },
    ],
  },
  {
    id: "assistants", title: "AI assistants",
    note: "Optional. Lets people use Wayfinder from Claude, ChatGPT and other assistants that support MCP. "
      + "The assistant works as the person who connected it, with the same access to data.",
    fields: [
      { key: "mcp", label: "MCP server", hint: "Turning this off stops every connected assistant", choices: SWITCH },
    ],
  },
  {
    id: "embedding", title: "Embedding",
    note: "Optional. Lets people show a dashboard, or one item from it, inside another application.",
    fields: [
      { key: "embedding", label: "Embedded dashboards", hint: "Turning this off stops every embedded dashboard", choices: SWITCH },
      { key: "embed_origins", label: "Sites that may show them", empty: "https://intranet.example.com",
        hint: "Separate with commas. Browsers refuse any site that is not listed.", when: (v) => v.embedding === "on" },
    ],
  },
  {
    id: "sign-in", title: "Sign-in",
    note: "People sign in with their Google account.",
    fields: [
      { key: "allowed_domains", label: "Email domains allowed", empty: "Any Google account",
        hint: "Separate with commas. Leave empty to allow any Google account." },
    ],
  },
];

const KNOWN = new Set(SECTIONS.flatMap((s) => s.fields.map((f) => f.key)));

function when(iso: string): string {
  if (!iso) return "Never";
  const d = new Date(iso);
  const days = Math.round((new Date().setHours(0, 0, 0, 0) - new Date(d).setHours(0, 0, 0, 0)) / 86400000);
  const time = d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" });
  if (days === 0) return `Today, ${time}`;
  if (days === 1) return `Yesterday, ${time}`;
  return d.toLocaleDateString([], { day: "numeric", month: "short", year: "numeric" });
}

export default function AdminPage() {
  const { auth, user } = useSession();
  const [data, setData] = useState<AdminSettings | null>(null);
  const [values, setValues] = useState<Values>({});
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [section, setSection] = useState(SECTIONS[0].id);
  const body = useRef<HTMLFormElement>(null);

  function load(d: AdminSettings) {
    setData(d);
    setValues(Object.fromEntries(d.settings.map((s) => [s.key, s.value])));
  }

  useEffect(() => {
    if (user?.role !== "admin") return;
    api.adminSettings().then(load).catch((e) => setError(e.message));
    api.adminUsers().then(setUsers).catch((e) => setError(e.message));
  }, [user]);

  if (user?.role !== "admin") {
    return <div className="empty"><p>Only administrators can see this page.</p></div>;
  }

  const byKey = new Map((data?.settings ?? []).map((s) => [s.key, s]));
  const changed = (data?.settings ?? []).filter((s) => (values[s.key] ?? "") !== s.value);

  async function run(fn: () => Promise<void>, done: string) {
    setError("");
    setMessage("");
    setSaving(true);
    try {
      await fn();
      setMessage(done);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  function save(e: FormEvent) {
    e.preventDefault();
    if (!changed.length) return;
    run(async () => load(await api.saveAdminSettings(Object.fromEntries(changed.map((s) => [s.key, values[s.key]])))),
      "Changes saved. They apply to everyone from now on.");
  }

  function reset(s: AdminSetting) {
    run(async () => {
      const d = await api.saveAdminSettings({ [s.key]: null });
      // Keep the other unsaved edits on the page.
      setData(d);
      setValues((v) => ({ ...v, [s.key]: d.settings.find((x) => x.key === s.key)?.value ?? "" }));
    }, "Set back to the installation's value.");
  }

  function update(u: AdminUser, patch: { role?: "admin" | "user"; disabled?: boolean }) {
    run(async () => setUsers(await api.updateUser(u.id, patch)), `Changes to ${u.name || u.email} saved.`);
  }

  function go(id: string) {
    setSection(id);
    body.current?.querySelector(`#${id}`)?.scrollIntoView({ block: "start" });
  }

  const control = (f: Field, s: AdminSetting): ReactNode => f.choices ? (
    <Seg label={f.label} items={f.choices} value={values[f.key] ?? ""} onChange={(id) => setValues({ ...values, [f.key]: id })} />
  ) : (
    <input name={f.key} aria-label={f.label} value={values[f.key] ?? ""} placeholder={s.default || f.empty || "Not set"}
      inputMode={f.key === "sample_rows" ? "numeric" : undefined}
      onChange={(e) => setValues({ ...values, [f.key]: e.target.value })} />
  );

  const note = (id: string): ReactNode => {
    if (id === "language-model" && data?.llm.provider) {
      return data.llm.enabled
        ? <p className="small ok"><Icon name="check" size={14} /> Working with {data.llm.model}</p>
        : <p className="inline-error">Not working: {data.llm.problem}</p>;
    }
    if (id === "assistants" && data?.info.mcp_url && values.mcp === "on") {
      return (
        <div className="admin-address">
          <CopyBox label="Server address" value={data.info.mcp_url} />
          <p className="small muted">{byKey.get("mcp")?.value === "on"
            ? "People add this address to their assistant as a custom connector, then sign in."
            : "The address works after you save the changes."}</p>
        </div>
      );
    }
    return null;
  };

  const other = (data?.settings ?? []).filter((s) => !KNOWN.has(s.key));
  const sections = SECTIONS.filter((s) => s.id !== "sign-in" || auth === "google");
  const nav = [...sections.map((s) => ({ id: s.id, title: s.title })), { id: "people", title: "People" }, { id: "installation", title: "Installation" }];

  return (
    <>
      <PageHead title="Administration">
        {changed.length > 0 && <span className="small muted">{changed.length} unsaved {changed.length === 1 ? "change" : "changes"}</span>}
        <button type="submit" form="admin-settings" className="btn primary" disabled={!changed.length || saving}>Save changes</button>
      </PageHead>
      <div className="side-page">
        <nav className="side-nav" aria-label="Administration sections">
          {nav.map((n) => (
            <button key={n.id} type="button" className={n.id === section ? "active" : ""} aria-current={n.id === section ? "true" : undefined}
              onClick={() => go(n.id)}>{n.title}</button>
          ))}
        </nav>
        <form id="admin-settings" ref={body} className="admin-body" onSubmit={save} aria-label="Settings">
          {error && <p className="inline-error" role="alert">{error}</p>}
          {message && <p className="notice" role="status">{message}</p>}
          {data && sections.map((sec) => (
            <section key={sec.id} id={sec.id} className="panel admin-section" aria-label={sec.title}>
              <h2>{sec.title}</h2>
              <p className="muted">{sec.note}</p>
              {[...sec.fields, ...(sec.id === "google-cloud" ? other.map((s): Field => ({ key: s.key, label: s.label, hint: "" })) : [])].map((f) => {
                const s = byKey.get(f.key);
                if (!s || (f.when && !f.when(values))) return null;
                return (
                  <div key={f.key} className="admin-row">
                    <div>
                      <strong>{f.label}</strong>
                      <span className="small muted">{f.hint}</span>
                    </div>
                    <div className="admin-control">
                      {control(f, s)}
                      {s.saved && (
                        <button type="button" className="link small" onClick={() => reset(s)} aria-label={`Use the installation's value for ${f.label}`}
                          title={`Installation value: ${s.default || "not set"}`}>Use the installation's value</button>
                      )}
                    </div>
                  </div>
                );
              })}
              {note(sec.id)}
            </section>
          ))}
          <section id="people" className="panel admin-section" aria-label="People">
            <h2>People</h2>
            {auth !== "google" && (
              <p className="muted">Sign-in is off, so there is one local user. Set <code>WAYFINDER_AUTH=google</code> to let
                people sign in with their Google accounts.</p>
            )}
            <div className="table-scroll">
              <table className="list">
                <thead><tr><th>Person</th><th>Role</th><th>Last sign-in</th><th>Status</th></tr></thead>
                <tbody>
                  {users.map((u) => {
                    const me = u.id === user.id;
                    return (
                      <tr key={u.id}>
                        <td>
                          <div className="person">
                            <Avatar name={u.name || u.email} picture={u.picture} me={me} />
                            <div><strong>{u.name || u.email}</strong><span className="small muted">{me ? "You" : u.email}</span></div>
                          </div>
                        </td>
                        <td>
                          <select aria-label={`Role for ${u.email}`} value={u.role} disabled={auth !== "google" || saving}
                            onChange={(e) => update(u, { role: e.target.value as "admin" | "user" })}>
                            <option value="admin">Administrator</option>
                            <option value="user">User</option>
                          </select>
                        </td>
                        <td>{auth === "google" ? when(u.last_login) : ""}</td>
                        <td>
                          <span className={u.disabled ? "muted" : "ok"}>{u.disabled ? "Disabled" : "Active"}</span>
                          {!me && (
                            <button type="button" className="link small person-toggle" disabled={saving}
                              aria-label={`${u.disabled ? "Enable" : "Disable"} ${u.email}`}
                              onClick={() => update(u, { disabled: !u.disabled })}>{u.disabled ? "Enable" : "Disable"}</button>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
          {data && (
            <section id="installation" className="panel admin-section" aria-label="Installation">
              <h2>Installation</h2>
              <p className="muted">Set when Wayfinder was installed.</p>
              <dl className="facts wide-facts">
                <dt>Sign-in</dt><dd>{data.info.auth === "google" ? "Google accounts" : "Off (one local user)"}</dd>
                <dt>Warehouse</dt><dd>{data.info.warehouse === "local" ? "DuckDB, on this computer" : "BigQuery"}</dd>
                <dt>Wayfinder's own database</dt><dd>{data.info.database}</dd>
                {data.info.public_url && <><dt>Address</dt><dd>{data.info.public_url}</dd></>}
                {data.info.admin_emails.length > 0 && <><dt>Fixed administrators</dt><dd>{data.info.admin_emails.join(", ")}</dd></>}
              </dl>
            </section>
          )}
        </form>
      </div>
    </>
  );
}
