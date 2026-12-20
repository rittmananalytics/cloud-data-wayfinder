import { FormEvent, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { api, AskAnswer } from "../api";
import Icon from "../components/Icon";

/** Ask a question in plain words; a language model picks a data set and refinements. */
export default function AskBar({ initial }: { initial?: string }) {
  const [question, setQuestion] = useState(initial ?? "");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AskAnswer | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    if (initial) setQuestion(initial);
  }, [initial]);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!question.trim()) return;
    setAsking(true);
    setError("");
    setAnswer(null);
    try {
      setAnswer(await api.ask(question));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAsking(false);
    }
  }

  const link = answer?.dataset
    ? `/datasets/${encodeURIComponent(answer.dataset.id)}/explore${answer.refinements.length
      ? `?r=${encodeURIComponent(JSON.stringify(answer.refinements))}` : ""}`
    : "";

  return (
    <div className="ask-bar">
      <form onSubmit={submit} className="assist-form">
        <Icon name="sparkle" size={14} />
        <input value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={1000}
          placeholder="Ask a question, e.g. which London rides got the lowest ratings last summer?"
          aria-label="Ask a question" />
        <button className="btn small" disabled={asking || !question.trim()}>{asking ? "Thinking…" : "Ask"}</button>
      </form>
      {error && <p className="error small">{error}</p>}
      {answer && (
        <div className="assist-answer" role="status">
          <p className="small">{answer.explanation}</p>
          {answer.dataset && (
            <div className="ask-result">
              <Link className="btn small primary" to={link}>Explore {answer.dataset.name}</Link>
              {answer.labels.map((l) => <span key={l} className="chip">{l}</span>)}
              {answer.attributes.length > 0 && (
                <span className="muted small">Look at: {answer.attributes.join(", ")}</span>
              )}
            </div>
          )}
          <p className="muted small">Answered by a language model from the catalog's metadata. Check the refinements in Explore.</p>
        </div>
      )}
    </div>
  );
}
