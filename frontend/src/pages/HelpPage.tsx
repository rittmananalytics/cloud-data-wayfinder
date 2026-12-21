import { MouseEvent, useEffect, useMemo, useRef, useState } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { Marked, Tokens } from "marked";
import Highlight from "../components/Highlight";
import Icon from "../components/Icon";
import { PageHead } from "../components/ui";

/** The user guide in docs/user-guide, built into the app so it works offline and matches the version. */
const pages = import.meta.glob("../../../docs/user-guide/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const images = import.meta.glob("../../../docs/images/*.png", { query: "?url", import: "default", eager: true }) as Record<string, string>;

const fileName = (path: string) => path.split("/").pop() ?? path;
const SOURCE = new Map(Object.entries(pages).map(([path, text]) => [fileName(path).replace(/\.md$/, ""), text]));
const IMAGE_URL = new Map(Object.entries(images).map(([path, url]) => [fileName(path), url]));

/** Contents, in the order of the guide's index page. */
const ORDER = ["index", "getting-started", "filters", "library", "analyze", "insights", "wrangle", "dashboards", "sharing", "embedding",
  "ai-assistants", "language-model", "administration", "fixing-problems"];
/** Page names in version 1, so old links still open the right page. */
const RENAMED: Record<string, string> = {
  catalog: "library", explore: "analyze", transform: "wrangle", discover: "dashboards", share: "sharing", troubleshooting: "fixing-problems",
};

/** GitHub-style heading anchors, so links written for GitHub work here too. */
export function slug(text: string): string {
  return text.trim().toLowerCase().replace(/<[^>]+>/g, "").replace(/[^\w\- ]/g, "").replace(/ /g, "-");
}

function titleOf(name: string): string {
  const m = (SOURCE.get(name) ?? "").match(/^# (.+)$/m);
  return name === "index" ? "Contents" : m ? m[1] : name;
}

/** Turns a link in the guide into an app address: page.md#part -> /help/page#part. */
function helpHref(href: string): string {
  if (/^[a-z]+:/i.test(href)) return href;
  const [path, hash] = href.split("#");
  if (!path) return `#${hash}`;
  if (path.endsWith(".md")) {
    const name = fileName(path).replace(/\.md$/, "");
    return `/help${name === "index" ? "" : `/${name}`}${hash ? `#${hash}` : ""}`;
  }
  return href;
}

const renderer = new Marked({
  gfm: true,
  renderer: {
    heading(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, { tokens, depth, text }: Tokens.Heading) {
      return `<h${depth} id="${slug(text)}">${this.parser.parseInline(tokens)}</h${depth}>\n`;
    },
    link(this: { parser: { parseInline: (t: Tokens.Generic[]) => string } }, { href, title, tokens }: Tokens.Link) {
      const target = helpHref(href);
      const external = /^https?:/i.test(target);
      return `<a href="${target}"${title ? ` title="${title}"` : ""}${external ? ' target="_blank" rel="noopener noreferrer"' : ""}>${this.parser.parseInline(tokens)}</a>`;
    },
    image({ href, title, text }: Tokens.Image) {
      const url = IMAGE_URL.get(fileName(href)) ?? href;
      return `<img src="${url}" alt="${text}"${title ? ` title="${title}"` : ""} />`;
    },
  },
});

interface Section { page: string; id: string; title: string; text: string }

/** The guide's text without its Markdown, for search. */
function plain(markdown: string): string {
  return markdown.replace(/```[\s\S]*?```/g, " ").replace(/!\[[^\]]*\]\([^)]*\)/g, " ").replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/^\|?[-| :]+\|?$/gm, " ").replace(/[*`|#>]/g, "").replace(/\s+/g, " ").trim();
}

const NAMES = ORDER.filter((n) => SOURCE.has(n)).concat([...SOURCE.keys()].filter((n) => !ORDER.includes(n)));

const SECTIONS: Section[] = NAMES.filter((n) => n !== "index").flatMap((page) =>
  (SOURCE.get(page) ?? "").split(/^(?=#{1,3} )/m).filter((part) => part.startsWith("#")).map((part) => {
    const [first, ...rest] = part.split("\n");
    const title = first.replace(/^#+ /, "").replace(/[*`]/g, "");
    return { page, id: first.startsWith("# ") ? "" : slug(first.replace(/^#+ /, "")), title, text: plain(rest.join("\n")) };
  }));

/** Sections that hold every word, best first: words in the heading count more than words in the text. */
function find(query: string): Section[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (!words.length) return [];
  return SECTIONS.map((s) => {
    const title = `${s.title} ${titleOf(s.page)}`.toLowerCase();
    const text = s.text.toLowerCase();
    if (!words.every((w) => title.includes(w) || text.includes(w))) return { s, score: 0 };
    return { s, score: words.reduce((n, w) => n + (s.title.toLowerCase().includes(w) ? 10 : title.includes(w) ? 4 : 0) + Math.min(3, text.split(w).length - 1), 1) };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score).slice(0, 20).map((r) => r.s);
}

/** The part of a section around the first word found. */
function excerpt(text: string, query: string): string {
  const word = query.toLowerCase().split(/\s+/).find((w) => w && text.toLowerCase().includes(w));
  const at = word ? text.toLowerCase().indexOf(word) : 0;
  const from = at > 60 ? text.indexOf(" ", at - 60) + 1 : 0;
  return `${from ? "… " : ""}${text.slice(from, from + 170)}${from + 170 < text.length ? "…" : ""}`;
}

export default function HelpPage() {
  const { page = "index" } = useParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const body = useRef<HTMLElement>(null);
  const [query, setQuery] = useState("");
  const results = useMemo(() => find(query), [query]);
  const source = SOURCE.get(page);

  const html = useMemo(() => (source ? (renderer.parse(source) as string) : ""), [source]);
  const sections = useMemo(
    () => [...(source ?? "").matchAll(/^## (.+)$/gm)].map((m) => ({ id: slug(m[1]), title: m[1].replace(/[*`]/g, "") })),
    [source],
  );

  useEffect(() => {
    // The work area scrolls, not the window.
    const pane = body.current?.closest(".sheet");
    if (!pane) return;
    const id = decodeURIComponent(hash.slice(1));
    const go = () => {
      const el = id ? document.getElementById(id) : null;
      pane.scrollTo(0, el ? el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 16 : 0);
    };
    go();
    if (!id) return;
    // Screenshots above the section change its position as they load: scroll again once they have.
    let live = true;
    const pending = [...(body.current?.querySelectorAll("img") ?? [])].filter((i) => !i.complete)
      .map((i) => new Promise((done) => { i.addEventListener("load", done, { once: true }); i.addEventListener("error", done, { once: true }); }));
    if (pending.length) Promise.all(pending).then(() => live && go());
    return () => { live = false; };
  }, [html, hash, query]);

  // Links inside the guide move within the app instead of reloading the page.
  function onClick(e: MouseEvent<HTMLElement>) {
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!a || !href || a.target === "_blank" || e.metaKey || e.ctrlKey || e.shiftKey) return;
    if (href.startsWith("/help") || href.startsWith("#")) {
      e.preventDefault();
      navigate(href.startsWith("#") ? { hash: href } : href);
    }
  }

  const moved = RENAMED[page];
  if (moved && !source) return <Navigate to={{ pathname: `/help/${moved}`, hash }} replace />;

  const order = NAMES.filter((n) => n !== "index");
  const at = order.indexOf(page);
  const before = at > 0 ? order[at - 1] : "";
  const after = page === "index" ? order[0] : at >= 0 && at < order.length - 1 ? order[at + 1] : "";
  const searching = query.trim() !== "";

  return (
    <>
      <PageHead title="User guide" />
      <div className="side-page help-page">
        <nav className="side-nav" aria-label="User guide">
          <label className="field-box">
            <Icon name="search" size={16} />
            <input type="search" aria-label="Search the guide" placeholder="Search the guide" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          {NAMES.map((n) => (
            <div key={n}>
              <Link to={n === "index" ? "/help" : `/help/${n}`} className={n === page && !searching ? "active" : undefined}
                aria-current={n === page && !searching ? "page" : undefined} onClick={() => setQuery("")}>{titleOf(n)}</Link>
              {n === page && !searching && n !== "index" && sections.length > 0 && (
                <ul>{sections.map((s) => <li key={s.id}><Link to={{ hash: s.id }}>{s.title}</Link></li>)}</ul>
              )}
            </div>
          ))}
        </nav>
        <div className="panel help-panel">
          {searching ? (
            <section aria-label="Search results" className="help-results">
              <h2>{results.length ? `${results.length} ${results.length === 1 ? "section" : "sections"} about “${query.trim()}”` : `Nothing in the guide about “${query.trim()}”`}</h2>
              {!results.length && <p className="muted">Try one word, or a shorter one.</p>}
              <ul>
                {results.map((r) => (
                  <li key={`${r.page}#${r.id}`}>
                    <Link to={{ pathname: `/help/${r.page}`, hash: r.id }} onClick={() => setQuery("")}><Highlight text={r.title} term={query} words /></Link>
                    <span className="small muted">{titleOf(r.page)}</span>
                    <p><Highlight text={excerpt(r.text, query)} term={query} words /></p>
                  </li>
                ))}
              </ul>
            </section>
          ) : source ? (
            <article ref={body} className="help-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
          ) : (
            <article className="help-body"><h1>Page not found</h1><p>There is no guide page called {page}. <Link to="/help">Contents</Link></p></article>
          )}
          {!searching && source && (
            <footer className="help-foot">
              {before && <Link className="btn ghost" to={`/help/${before}`} rel="prev"><Icon name="chevron-left" size={16} /> {titleOf(before)}</Link>}
              {after && <Link className="btn ghost next" to={`/help/${after}`} rel="next">{titleOf(after)} <Icon name="chevron-right" size={16} /></Link>}
            </footer>
          )}
        </div>
      </div>
    </>
  );
}
