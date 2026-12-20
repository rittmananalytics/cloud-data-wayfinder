import Logo from "../components/Logo";

export default function SignInPage() {
  const error = new URLSearchParams(window.location.search).get("auth_error");
  return (
    <div className="signin">
      <div className="signin-card">
        <h1 className="signin-brand"><Logo size={40} /><span className="sr-only">Cloud Data Wayfinder</span></h1>
        <p className="signin-tagline">Open source data discovery</p>
        <p>Sign in with your Google account. You will see the BigQuery data sets and Cloud
          Storage buckets your Google account can already read.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <a className="btn primary signin-button" href="/api/auth/login">Sign in with Google</a>
      </div>
    </div>
  );
}
