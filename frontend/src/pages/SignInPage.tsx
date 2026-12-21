import { useMemo } from "react";
import Logo from "../components/Logo";

/** Small seeded random generator, so the background is the same on every visit. */
function rng(seed: number) {
  return () => {
    seed = (seed * 1664525 + 1013904223) % 4294967296;
    return seed / 4294967296;
  };
}

/** A closed, wavy ring: one contour line on a terrain map. */
function contour(cx: number, cy: number, r: number, p1: number, p2: number): string {
  const pts = Array.from({ length: 96 }, (_, i) => {
    const a = (Math.PI * 2 * i) / 96;
    const k = r * (1 + 0.16 * Math.sin(3 * a + p1) + 0.07 * Math.sin(5 * a + p2) + 0.04 * Math.sin(8 * a + p1 * 2));
    return `${(cx + k * Math.cos(a)).toFixed(1)},${(cy + k * 0.72 * Math.sin(a)).toFixed(1)}`;
  });
  return `M${pts.join("L")}Z`;
}

/** A terrain map: contour lines, a map grid and a marked route with waypoints. */
function MapBackground() {
  const { rings, route, stops } = useMemo(() => {
    const rand = rng(20261221);
    const peaks = [
      { x: 330, y: 260, n: 9 }, { x: 1290, y: 720, n: 11 }, { x: 1380, y: 170, n: 6 }, { x: 420, y: 880, n: 7 },
    ];
    const rings = peaks.flatMap((pk) => {
      const p1 = rand() * 6, p2 = rand() * 6;
      return Array.from({ length: pk.n }, (_, i) => ({ d: contour(pk.x, pk.y, 26 + i * 30, p1 + i * 0.12, p2 - i * 0.1), major: i % 4 === 3 }));
    });
    const stops = [[120, 640], [470, 560], [760, 690], [1030, 470], [1240, 380], [1520, 300]];
    const route = stops.reduce((acc, [x, y], i) => {
      if (i === 0) return `M${x},${y}`;
      const [px, py] = stops[i - 1];
      return `${acc} C${px + (x - px) / 2},${py} ${px + (x - px) / 2},${y} ${x},${y}`;
    }, "");
    return { rings, route, stops };
  }, []);
  return (
    <svg className="signin-map" viewBox="0 0 1600 1000" preserveAspectRatio="xMidYMid slice" aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <line key={`v${i}`} x1={i * 200} y1={0} x2={i * 200} y2={1000} stroke="rgba(191,198,255,0.06)" />
      ))}
      {Array.from({ length: 6 }, (_, i) => (
        <line key={`h${i}`} x1={0} y1={i * 200} x2={1600} y2={i * 200} stroke="rgba(191,198,255,0.06)" />
      ))}
      {rings.map((r, i) => (
        <path key={i} d={r.d} fill="none" stroke={r.major ? "rgba(191,198,255,0.26)" : "rgba(191,198,255,0.12)"} strokeWidth={r.major ? 1.6 : 1} />
      ))}
      <path d={route} fill="none" stroke="rgba(141,153,255,0.75)" strokeWidth="2.5" strokeDasharray="2 9" strokeLinecap="round" />
      {stops.map(([x, y], i) => (
        <g key={i}>
          <circle cx={x} cy={y} r={i === stops.length - 1 ? 13 : 9} fill="none" stroke="rgba(191,198,255,0.5)" strokeWidth="2" />
          <circle cx={x} cy={y} r={3.5} fill="#BFC6FF" />
        </g>
      ))}
      <g transform="translate(1440 860)" opacity="0.22">
        <circle r="70" fill="none" stroke="#BFC6FF" strokeWidth="2" />
        <circle r="54" fill="none" stroke="#BFC6FF" strokeWidth="1" strokeDasharray="1 7" />
        {["N", "E", "S", "W"].map((l, i) => (
          <text key={l} x={[0, 84, 0, -84][i]} y={[-80, 5, 92, 5][i]} fill="#BFC6FF" fontSize="15" textAnchor="middle" fontWeight="500">{l}</text>
        ))}
        <path d="M0,-58 L9,0 L0,58 L-9,0 Z" fill="#BFC6FF" />
      </g>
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
      <MapBackground />
      <main className="signin-card">
        <h1 className="signin-brand"><Logo size={36} /><span className="sr-only">Cloud Data Wayfinder</span></h1>
        <p className="signin-tagline">Open source data discovery<br />for BigQuery and Cloud Storage</p>
        {error && <p className="error" role="alert">{error}</p>}
        <a className="signin-google" href="/api/auth/login"><GoogleG /> Sign in with Google</a>
        <p className="signin-note">You see the data your Google account can already read.</p>
        <a className="signin-repo" href="https://github.com/rittmananalytics/cloud-data-wayfinder" target="_blank" rel="noopener noreferrer">
          <GitHubMark /> Source code on GitHub
        </a>
      </main>
    </div>
  );
}
