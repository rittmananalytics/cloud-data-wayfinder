import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Assistant } from "../api";
import { useSession } from "../auth/session";
import CopyBox from "../components/CopyBox";
import Icon from "../components/Icon";
import { shortDate } from "../dashboards/words";

const day = (seconds: number) => shortDate(new Date(seconds * 1000).toISOString());

const EXAMPLES = [
  "Add the rides table from the london dataset and tell me what is in it",
  "Remove rows with no city, group the fares by month and publish the result as Monthly fares",
  "Make a dashboard from Monthly fares with a line chart by month and a table",
  "Make a flow that refreshes Rides tidy, then Monthly fares, and run it every day at 6",
  "Help me show the Monthly fares dashboard on our website",
];

/** Served by the MCP server, from backend/wayfinder/skills. */
const SKILLS = [
  { name: "use-wayfinder", what: "Find, clean, join, publish and chart data, set up flows, and tidy up after" },
  { name: "publish-dashboard-externally", what: "Prepare a dashboard for people outside the company, and show it on a website" },
];

/** How to use Wayfinder from Claude, ChatGPT and other assistants, and which ones are connected. */
export default function AssistantsPage() {
  const { auth, mcp_url: url, user } = useSession();
  const [list, setList] = useState<Assistant[]>([]);
  const [error, setError] = useState("");
  const signIn = auth === "google";

  useEffect(() => {
    if (url && signIn) api.assistants().then(setList).catch((e) => setError(e.message));
  }, [url, signIn]);

  async function disconnect(a: Assistant) {
    setError("");
    try {
      await api.disconnectAssistant(a.id);
      setList((l) => l.filter((x) => x.id !== a.id));
    } catch (e) {
      setError((e as Error).message);
    }
  }

  if (!url) {
    return (
      <div className="admin">
        <h1>AI assistants</h1>
        <div className="empty">
          <p>The connection for AI assistants is off. {user?.role === "admin"
            ? <>Turn it on under <Link to="/admin">Administration</Link>, AI assistants.</> : "An administrator can turn it on."}</p>
        </div>
      </div>
    );
  }

  return (
    <div className="admin assistants">
      <h1>AI assistants</h1>
      <section className="admin-section" aria-label="Connect an assistant">
        <h2>Connect an assistant</h2>
        <p className="muted">Ask an assistant to add data, wrangle it, publish data sets, build dashboards and set up flows in Wayfinder.
          It works as you, with your access to data. It can delete dashboards, flows and data sets published from
          Wayfinder, and asks you first. It cannot delete any other table.</p>
        <CopyBox label="Address" value={url} />
        {signIn ? (
          <div className="assistant-steps">
            <div>
              <h3>Claude</h3>
              <ol>
                <li>Open Connectors, then choose Add and Add custom connector.</li>
                <li>Paste the address and choose Add.</li>
                <li>Choose Connect, sign in with Google and allow access.</li>
              </ol>
              <p className="muted small">On Team and Enterprise plans an owner adds it first, under Organization settings, Connectors.</p>
            </div>
            <div>
              <h3>ChatGPT</h3>
              <ol>
                <li>Open Plugins, choose the plus button, then Add custom MCP server.</li>
                <li>Enter a name, paste the address as the server URL and choose OAuth.</li>
                <li>Choose Create as a plugin and install it, then sign in with Google and allow access.</li>
              </ol>
              <p className="muted small">Your workspace may need an administrator to allow this.</p>
            </div>
          </div>
        ) : (
          <p className="small">Sign-in is off, so only assistants on this computer can connect, such as Claude Code. Claude and
            ChatGPT on the web need an installation with Google sign-in.</p>
        )}
        <p className="small"><Link to="/help/ai-assistants">What an assistant can do</Link></p>
      </section>
      {signIn && (
        <section className="admin-section" aria-label="Connected assistants">
          <h2>Connected assistants</h2>
          {error && <p className="inline-error" role="alert">{error}</p>}
          {!list.length && <p className="muted">None yet.</p>}
          <ul className="line-list" aria-label="Connected">
            {list.map((a) => (
              <li key={a.id}>
                <span className="line-main">
                  <Icon name="link" size={16} />
                  <span><strong>{a.name}</strong><span className="muted small">Connected {day(a.created_at)}, last used {day(a.last_used)}</span></span>
                </span>
                <button type="button" className="btn small" aria-label={`Disconnect ${a.name}`} onClick={() => disconnect(a)}>Disconnect</button>
              </li>
            ))}
          </ul>
        </section>
      )}
      <section className="admin-section" aria-label="Skills">
        <h2>Skills</h2>
        <p className="muted">Guides that tell an assistant how to do things in Wayfinder. They come with the connection, so there is nothing to install.</p>
        <ul className="line-list">
          {SKILLS.map((s) => (
            <li key={s.name}><span className="line-main"><Icon name="file" size={16} />
              <span><strong>{s.name}</strong><span className="muted small">{s.what}</span></span></span></li>
          ))}
        </ul>
      </section>
      <section className="admin-section" aria-label="Things to ask">
        <h2>Things to ask</h2>
        <ul className="assistant-examples">{EXAMPLES.map((e) => <li key={e}>{e}</li>)}</ul>
      </section>
    </div>
  );
}
