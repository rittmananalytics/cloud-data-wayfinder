import { MouseEvent, useEffect, useMemo, useRef } from "react";
import { Link, Navigate, useLocation, useNavigate, useParams } from "react-router-dom";
import { Marked, Tokens } from "marked";

/** The user guide in docs/user-guide, built into the app so it works offline and matches the version. */
const pages = import.meta.glob("../../../docs/user-guide/*.md", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const images = import.meta.glob("../../../docs/images/*.png", { query: "?url", import: "default", eager: true }) as Record<string, string>;

const fileName = (path: string) => path.split("/").pop() ?? path;
const SOURCE = new Map(Object.entries(pages).map(([path, text]) => [fileName(path).replace(/\.md$/, ""), text]));
const IMAGE_URL = new Map(Object.entries(images).map(([path, url]) => [fileName(path), url]));

/** Contents, in the order of the guide's index page. */
const ORDER = ["index", "getting-started", "library", "analyze", "insights", "filters", "wrangle", "dashboards", "flows", "sharing", "embedding",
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

export default function HelpPage() {
  const { page = "index" } = useParams();
  const { hash } = useLocation();
  const navigate = useNavigate();
  const body = useRef<HTMLElement>(null);
  const source = SOURCE.get(page);

  const html = useMemo(() => (source ? (renderer.parse(source) as string) : ""), [source]);
  const sections = useMemo(
    () => [...(source ?? "").matchAll(/^## (.+)$/gm)].map((m) => ({ id: slug(m[1]), title: m[1].replace(/[*`]/g, "") })),
    [source],
  );

  useEffect(() => {
    // Scroll only the guide's own pane, so the header stays in view.
    const pane = body.current?.parentElement;
    if (!pane) return;
    const id = decodeURIComponent(hash.slice(1));
    const go = () => {
      const el = id ? document.getElementById(id) : null;
      pane.scrollTo(0, el ? el.getBoundingClientRect().top - pane.getBoundingClientRect().top + pane.scrollTop - 12 : 0);
    };
    go();
    if (!id) return;
    // Screenshots above the section change its position as they load: scroll again once they have.
    let live = true;
    const pending = [...pane.querySelectorAll("img")].filter((i) => !i.complete)
      .map((i) => new Promise((done) => { i.addEventListener("load", done, { once: true }); i.addEventListener("error", done, { once: true }); }));
    if (pending.length) Promise.all(pending).then(() => live && go());
    return () => { live = false; };
  }, [html, hash]);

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

  const names = ORDER.filter((n) => SOURCE.has(n)).concat([...SOURCE.keys()].filter((n) => !ORDER.includes(n)));

  if (RENAMED[page]) return <Navigate to={`/help/${RENAMED[page]}${hash}`} replace />;

  return (
    <div className="help-page">
      <nav className="help-nav" aria-label="User guide">
        <h2>User guide</h2>
        <ul>
          {names.map((n) => (
            <li key={n}>
              <Link to={n === "index" ? "/help" : `/help/${n}`} className={n === page ? "active" : undefined}
                aria-current={n === page ? "page" : undefined}>{titleOf(n)}</Link>
              {n === page && sections.length > 0 && (
                <ul className="help-sections">
                  {sections.map((s) => <li key={s.id}><Link to={{ hash: s.id }}>{s.title}</Link></li>)}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </nav>
      <div className="help-scroll">
        {source ? (
          <article ref={body} className="help-body" onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
        ) : (
          <article className="help-body"><h1>Page not found</h1><p>There is no guide page called {page}. <Link to="/help">Contents</Link></p></article>
        )}
      </div>
    </div>
  );
}
