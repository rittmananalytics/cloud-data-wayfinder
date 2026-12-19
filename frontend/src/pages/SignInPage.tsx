import Icon from "../components/Icon";

export default function SignInPage() {
  const error = new URLSearchParams(window.location.search).get("auth_error");
  return (
    <div className="signin">
      <div className="signin-card">
        <div className="brand signin-brand">
          <Icon name="compass" size={28} />
          <span>Wayfinder</span>
        </div>
        <p>Sign in with your Google account. You will see the BigQuery data sets and Cloud
          Storage buckets your Google account can already read.</p>
        {error && <p className="error" role="alert">{error}</p>}
        <a className="btn primary signin-button" href="/api/auth/login">Sign in with Google</a>
      </div>
    </div>
  );
}
