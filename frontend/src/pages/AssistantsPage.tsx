import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Assistant } from "../api";
import { useSession } from "../auth/session";
import CopyBox from "../components/CopyBox";
import Icon from "../components/Icon";
import { PageHead } from "../components/ui";
import { shortDate } from "../dashboards/words";

const day = (seconds: number) => shortDate(new Date(seconds * 1000).toISOString());

const EXAMPLES = [
  "Add the rides table from the london dataset and tell me what is in it",
  "Remove rows with no city, group the fares by month and publish the result as Monthly fares",
  "Make a dashboard from Monthly fares with a line chart by month and a table",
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
      <>
        <PageHead title="AI assistants" />
        <div className="empty">
          <p>The connection for AI assistants is off. {user?.role === "admin"
            ? <>Turn it on under <Link to="/admin">Administration</Link>, AI assistants.</> : "An administrator can turn it on."}</p>
        </div>
      </>
    );
  }

  return (
    <>
      <PageHead title="AI assistants" />
      <div className="assistants">
        <section className="panel admin-section" aria-label="Connect an assistant">
          <h2>Connect an assistant</h2>
          <p className="muted">Ask an assistant to add data, wrangle it, publish data sets and build dashboards in Wayfinder.
            It works as you, with your access to data. It cannot delete data sets or dashboards.</p>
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
          <section className="panel admin-section" aria-label="Connected assistants">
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
        <section className="panel admin-section" aria-label="Things to ask">
          <h2>Things to ask</h2>
          <ul className="assistant-examples">{EXAMPLES.map((e) => <li key={e}>{e}</li>)}</ul>
        </section>
      </div>
    </>
  );
}
