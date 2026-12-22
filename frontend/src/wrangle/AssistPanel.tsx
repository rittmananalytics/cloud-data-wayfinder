import { FormEvent, useState } from "react";
import { api, AssistedSteps, TransformStep } from "../api";
import Icon from "../components/Icon";

type Proposed = AssistedSteps["steps"][number];

function clean(s: Proposed): TransformStep {
  const { label: _label, reason: _reason, ...step } = s;
  return step;
}

/** Describe a change in words and get proposed steps from the language model. */
export default function AssistPanel({ datasetId, steps, busy, onAdd, onPreview }: {
  datasetId: string;
  steps: TransformStep[];
  busy: boolean;
  onAdd: (steps: TransformStep[]) => Promise<boolean>;
  onPreview: (step: TransformStep | null) => void;
}) {
  const [request, setRequest] = useState("");
  const [asking, setAsking] = useState(false);
  const [answer, setAnswer] = useState<AssistedSteps | null>(null);
  const [error, setError] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!request.trim()) return;
    setAsking(true);
    setError("");
    setAnswer(null);
    onPreview(null);
    try {
      setAnswer(await api.assistSteps(datasetId, steps, request));
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setAsking(false);
    }
  }

  async function add(list: Proposed[]) {
    onPreview(null);
    if (await onAdd(list.map(clean))) {
      const rest = answer?.steps.filter((s) => !list.includes(s)) ?? [];
      setAnswer(rest.length && answer ? { ...answer, steps: rest } : null);
      if (!rest.length) setRequest("");
    }
  }

  return (
    <div className="assist-panel">
      <form onSubmit={submit} className="assist-form">
        <Icon name="sparkle" size={14} />
        <input value={request} onChange={(e) => setRequest(e.target.value)} maxLength={2000}
          placeholder="Describe a change, e.g. make city title case and remove rides under £5"
          aria-label="Describe a change" />
        <button className="btn small" disabled={asking || busy || !request.trim()}>
          {asking ? "Thinking…" : "Suggest steps"}
        </button>
      </form>
      {error && <p className="error small">{error}</p>}
      {answer && (
        <div className="assist-answer">
          {answer.explanation && <p className="small">{answer.explanation}</p>}
          {answer.steps.length > 0 && (
            <ol className="assist-steps">
              {answer.steps.map((s, i) => (
                <li key={i}>
                  <div>
                    <strong>{s.label}</strong>
                    {s.reason && <span className="muted small">{s.reason}</span>}
                  </div>
                  {answer.steps.length === 1 || i === 0 ? (
                    <button className="btn small" type="button" onClick={() => onPreview(clean(s))}
                      aria-label={`Preview: ${s.label}`}>Preview</button>
                  ) : null}
                  {i === 0 && (
                    <button className="btn small primary" type="button" disabled={busy}
                      onClick={() => add([s])} aria-label={`Add: ${s.label}`}>Add</button>
                  )}
                </li>
              ))}
            </ol>
          )}
          {answer.steps.length > 1 && (
            <button className="btn small primary" type="button" disabled={busy}
              onClick={() => add(answer.steps)}>Add all {answer.steps.length} steps</button>
          )}
          {answer.problems.length > 0 && (
            <p className="muted small">{answer.problems.join(". ")}</p>
          )}
          <p className="muted small">Suggested by a language model and checked by Wayfinder. Preview before you add.</p>
        </div>
      )}
    </div>
  );
}
