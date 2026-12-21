import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, Embed, PageComponent, RefinementMap } from "../api";
import Icon from "../components/Icon";
import { Seg } from "../components/ui";
import { copyText, filtersText, Names, shortDate } from "./words";

const attribute = (s: string) => s.replace(/&/g, "&amp;").replace(/"/g, "&quot;").replace(/</g, "&lt;");

/** The HTML to paste into the other application. */
export function embedCode(e: Embed, origin = window.location.origin): string {
  if (e.access === "link") {
    return `<iframe src="${origin}/embed#t=${e.token}" title="${attribute(e.name)}" style="width: 100%; height: ${e.component_id ? 380 : 800}px; border: 0"></iframe>`;
  }
  return `<div id="wayfinder-${e.id}"></div>
<script src="${origin}/embed.js"></script>
<script>
  // Your server signs a token for each viewer and returns it here.
  Wayfinder.embed("#wayfinder-${e.id}", { token: () => fetch("/wayfinder-token").then((r) => r.text()) });
</script>`;
}

function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-box">
      <div className="copy-head"><span>{label}</span>
        <button type="button" className="btn small" onClick={async () => setCopied(await copyText(value))}>{copied ? "Copied" : "Copy"}</button></div>
      <pre tabIndex={0} aria-label={label}>{value}</pre>
    </div>
  );
}

/** Puts this dashboard, or one item from it, inside another application. */
export default function EmbedSection({ projectId, items, sites, filters, names, start }: {
  projectId: number;
  items: PageComponent[];
  /** Sites the administrator allows. */
  sites: string[];
  filters: RefinementMap;
  names: Names;
  /** Opens the form with this item chosen. */
  start?: string;
}) {
  const [list, setList] = useState<Embed[]>([]);
  const [open, setOpen] = useState(!!start);
  const [item, setItem] = useState(start ?? "");
  const [access, setAccess] = useState<Embed["access"]>("link");
  const [interactive, setInteractive] = useState(true);
  const [keep, setKeep] = useState(false);
  const [made, setMade] = useState<Embed | null>(null);
  const [copied, setCopied] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const text = filtersText(filters, names);
  const fail = (e: Error) => setError(e.message);

  useEffect(() => { api.embeds(projectId).then(setList).catch(fail); }, [projectId]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError("");
    try {
      const next = await api.addEmbed(projectId, { component_id: item, access, interactive, filters: keep && text ? filters : {} });
      setList((l) => [next, ...l]);
      setMade(next);
      setOpen(false);
    } catch (x) { fail(x as Error); } finally { setBusy(false); }
  }
  async function turnOff(e: Embed) {
    if (!window.confirm(`Turn off "${e.name}"? It stops showing everywhere it is embedded.`)) return;
    try {
      await api.deleteEmbed(e.id);
      setList((l) => l.filter((x) => x.id !== e.id));
      if (made?.id === e.id) setMade(null);
    } catch (x) { fail(x as Error); }
  }

  return (
    <section className="drawer-section" aria-label="Embed">
      <div className="drawer-section-head"><h3>Embed</h3>
        {!open && <button type="button" className="btn small ghost" onClick={() => { setOpen(true); setMade(null); }}><Icon name="code" size={15} />Get embed code</button>}
      </div>
      {error && <p className="inline-error" role="alert">{error}</p>}
      {!open && !made && !list.length && <p className="muted small">Shows this dashboard, or one item from it, inside another application.</p>}
      {open && (
        <form className="drawer-form" aria-label="Get embed code" onSubmit={submit}>
          <label className="field">What to embed
            <select value={item} onChange={(e) => setItem(e.target.value)}>
              <option value="">The whole dashboard</option>
              {items.map((c) => <option key={c.id} value={c.id}>{c.title}</option>)}
            </select>
          </label>
          <div className="field">Who can see it
            <Seg label="Who can see it" value={access} onChange={setAccess} items={[{ id: "link", label: "Anyone with the code" }, { id: "signed", label: "Signed by your server" }]} />
          </div>
          <p className="muted small">{access === "link"
            ? "Anyone who can open the page, or who has its address, sees this data."
            : "Your server gives each viewer a short-lived token, which can limit the rows they see."}</p>
          <label className="check"><input type="checkbox" checked={interactive} onChange={(e) => setInteractive(e.target.checked)} />Viewers can filter</label>
          {text && <label className="check"><input type="checkbox" checked={keep} onChange={(e) => setKeep(e.target.checked)} /><span>Always filter by {text}</span></label>}
          <p className="drawer-note"><Icon name="view" size={16} />Viewers see the data through your access. They do not sign in to Wayfinder.</p>
          <div className="row-actions"><button type="submit" className="btn small primary" disabled={busy}>Create code</button>
            <button type="button" className="btn small" onClick={() => setOpen(false)}>Cancel</button></div>
        </form>
      )}
      {made && (
        <div className="drawer-form" role="status">
          <CopyBox label={`Code for ${made.name}`} value={embedCode(made)} />
          {made.secret && (
            <>
              <CopyBox label="Signing secret" value={made.secret} />
              <p className="small">Copy the secret now. It is not shown again. Keep it on your server. <Link to="/help/embedding#signed-tokens">How to sign a token</Link></p>
            </>
          )}
          {sites.length ? <p className="muted small">Works on {sites.join(", ")}.</p>
            : <p className="notice">No sites can show it yet. An administrator adds them under Administration, Embedding.</p>}
        </div>
      )}
      <ul className="line-list" aria-label="Embeds">
        {list.map((e) => (
          <li key={e.id}>
            <span className="line-main">
              <Icon name={e.component_id ? "chart" : "dashboard"} size={16} />
              <span><strong>{e.name}</strong><span className="muted small">
                {[e.access === "link" ? "Anyone with the code" : "Signed", filtersText(e.filters, names), e.last_used ? `last shown ${shortDate(e.last_used)}` : "not shown yet"].filter(Boolean).join(", ")}
              </span></span>
            </span>
            {copied === e.id && <span className="muted small" role="status">Copied</span>}
            <button type="button" className="icon-btn" title="Copy code" aria-label={`Copy code for ${e.name}`} onClick={async () => { if (await copyText(embedCode(e))) setCopied(e.id); }}><Icon name="code" size={16} /></button>
            <button type="button" className="icon-btn" title="Turn off" aria-label={`Turn off ${e.name}`} onClick={() => turnOff(e)}><Icon name="trash" size={16} /></button>
          </li>
        ))}
      </ul>
    </section>
  );
}
