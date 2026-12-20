import { useMemo } from "react";
import Logo from "../components/Logo";

/** Small seeded random generator, so the background is the same on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

function hexagon(cx: number, cy: number, r: number) {
  return Array.from({ length: 6 }, (_, i) => {
    const a = (Math.PI / 3) * i + Math.PI / 6;
    return `${(cx + r * Math.cos(a)).toFixed(1)},${(cy + r * Math.sin(a)).toFixed(1)}`;
  }).join(" ");
}

/** A data network: nodes joined to their nearest neighbours, over a field of hexagons. */
function NetworkBackground() {
  const { nodes, links, hexes } = useMemo(() => {
    const rand = rng(20261220);
    const nodes = Array.from({ length: 46 }, () => ({
      x: rand() * 1600, y: rand() * 1000, r: 2 + rand() * 7, hub: rand() < 0.12,
    }));
    const links: [number, number][] = [];
    nodes.forEach((n, i) => {
      nodes.map((m, j) => ({ j, d: Math.hypot(n.x - m.x, n.y - m.y) }))
        .filter((o) => o.j !== i).sort((a, b) => a.d - b.d).slice(0, 2)
        .forEach((o) => { if (o.d < 320 && !links.some(([a, b]) => a === o.j && b === i)) links.push([i, o.j]); });
    });
    const hexes = Array.from({ length: 22 }, () => ({ x: rand() * 1600, y: rand() * 1000, r: 30 + rand() * 70, o: 0.04 + rand() * 0.08 }));
    return { nodes, links, hexes };
  }, []);
  return (
    <svg className="signin-network" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {hexes.map((h, i) => (
        <polygon key={i} points={hexagon(h.x, h.y, h.r)} fill={`rgba(141,153,255,${h.o})`} stroke="rgba(191,198,255,0.12)" />
      ))}
      {links.map(([a, b], i) => (
        <line key={i} x1={nodes[a].x} y1={nodes[a].y} x2={nodes[b].x} y2={nodes[b].y} stroke="rgba(191,198,255,0.28)" strokeWidth="1.2" />
      ))}
      {nodes.map((n, i) => n.hub ? (
        <g key={i}>
          <circle cx={n.x} cy={n.y} r={n.r + 12} fill="none" stroke="rgba(191,198,255,0.35)" strokeWidth="2" />
          <circle cx={n.x} cy={n.y} r={n.r + 4} fill="rgba(141,153,255,0.55)" />
        </g>
      ) : (
        <circle key={i} cx={n.x} cy={n.y} r={n.r} fill="rgba(191,198,255,0.45)" />
      ))}
    </svg>
  );
}

function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

function GitHubMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 16 16" aria-hidden="true" fill="currentColor">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82.64-.18 1.32-.27 2-.27.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0016 8c0-4.42-3.58-8-8-8z" />
    </svg>
  );
}

export default function SignInPage() {
  const error = new URLSearchParams(window.location.search).get("auth_error");
  return (
    <div className="signin">
      <NetworkBackground />
      <div className="signin-words" aria-hidden="true">
        <span className="w-find">FIND</span>
        <span className="w-explore">EXPLORE</span>
        <span className="w-transform">TRANSFORM</span>
        <span className="w-discover">DISCOVER</span>
      </div>
      <main className="signin-frame">
        <div className="signin-card">
          <h1 className="signin-brand"><Logo size={36} /><span className="sr-only">Cloud Data Wayfinder</span></h1>
          <p className="signin-tagline">Open source data discovery<br />for BigQuery and Cloud Storage</p>
          {error && <p className="error" role="alert">{error}</p>}
          <a className="signin-google" href="/api/auth/login"><GoogleG /> Sign in with Google</a>
          <p className="signin-note">You see the data your Google account can already read.</p>
          <a className="signin-repo" href="https://github.com/rittmananalytics/cloud-data-wayfinder" target="_blank" rel="noopener noreferrer">
            <GitHubMark /> Source code on GitHub
          </a>
        </div>
      </main>
    </div>
  );
}
