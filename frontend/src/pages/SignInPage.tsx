import Contours from "../components/Contours";
import Logo from "../components/Logo";

/** The four modules, in the order people use them, as stops on a route. */
const STOPS: [number, number, string, string][] = [
  [110, 700, "Library", "Find a data set"],
  [300, 520, "Analyze", "See what is in it"],
  [470, 340, "Wrangle", "Fix what is wrong"],
  [640, 205, "Dashboards", "Share the answer"],
];

const ROUTE = STOPS.reduce((d, [x, y], i) => {
  if (!i) return `M${x} ${y}`;
  const [px, py] = STOPS[i - 1];
  return `${d}C${(px + x) / 2} ${py} ${(px + x) / 2} ${y} ${x} ${y}`;
}, "");

function RouteMap() {
  return (
    <svg viewBox="0 0 900 876" preserveAspectRatio="xMidYMid slice" role="img"
      aria-label={`A route through ${STOPS.map((s) => s[2]).join(", ")}`}>
      <Contours cx={210} cy={220} rings={9} gap={30} color="#BFC6FF" strong={0.34} faint={0.16} />
      <Contours cx={690} cy={640} rings={12} gap={30} color="#BFC6FF" strong={0.34} faint={0.16} />
      <Contours cx={640} cy={120} rings={5} gap={30} color="#BFC6FF" strong={0.34} faint={0.16} />
      <path d={ROUTE} fill="none" stroke="#BFC6FF" strokeWidth="3" strokeDasharray="1 10" strokeLinecap="round" />
      {STOPS.map(([x, y, name, what]) => (
        <g key={name}>
          <circle cx={x} cy={y} r="12" fill="#2B3377" stroke="#fff" strokeWidth="2.5" />
          <circle cx={x} cy={y} r="4.5" fill="#fff" />
          <text x={x + 4} y={y + 42} fill="#fff" fontSize="20" fontWeight="600">{name}</text>
          <text x={x + 4} y={y + 64} fill="#D5D9FF" fontSize="14.5">{what}</text>
        </g>
      ))}
    </svg>
  );
}

export function GoogleG() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}

export default function SignInPage() {
  const error = new URLSearchParams(window.location.search).get("auth_error");
  // An assistant asking for access sends the person here first; go back to it after sign-in.
  const next = new URLSearchParams(window.location.search).get("next");
  return (
    <div className="signin">
      <main>
        <span className="signin-brand"><Logo size={28} /></span>
        <div className="signin-form">
          <h1>Find your way around your data</h1>
          <p className="signin-lead">Open source data discovery for BigQuery and Cloud Storage.</p>
          {error && <p className="inline-error" role="alert">{error}</p>}
          <a className="signin-google" href={`/api/auth/login${next ? `?${new URLSearchParams({ next })}` : ""}`}><GoogleG /> Sign in with Google</a>
          <p className="muted">You see the data your Google account can already read.</p>
        </div>
        <a href="https://github.com/rittmananalytics/cloud-data-wayfinder" target="_blank" rel="noopener noreferrer">Source code on GitHub</a>
      </main>
      <div className="signin-map"><RouteMap /></div>
    </div>
  );
}
