import { FormEvent, useState } from "react";
import { api, AssistedSteps, TransformStep } from "../api";
import Icon from "../components/Icon";

type Proposed = AssistedSteps["steps"][number];

function clean(s: Proposed): TransformStep {
  const { label: _label, reason: _reason, ...step } = s;
  return step;
}

/** Describe a change in words and get proposed steps from the language model. */
export default function AssistPanel({ datasetId, steps, busy, onAdd, onPreview, onClose }: {
  datasetId: string;
  steps: TransformStep[];
  busy: boolean;
  onAdd: (steps: TransformStep[]) => Promise<boolean>;
  onPreview: (step: TransformStep | null) => void;
  onClose: () => void;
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
    <section className="assist" aria-label="Describe a change">
      <form onSubmit={submit} className="assist-form">
        <label className="field-box"><Icon name="sparkle" size={16} />
          <input value={request} onChange={(e) => setRequest(e.target.value)} maxLength={2000} autoFocus
            placeholder="Make city title case and remove rides under £5" aria-label="Describe a change" /></label>
        <button className="btn small primary" disabled={asking || busy || !request.trim()}>{asking ? "Thinking…" : "Suggest steps"}</button>
        <button type="button" className="icon-btn" onClick={() => { onPreview(null); onClose(); }} aria-label="Close"><Icon name="close" size={17} /></button>
      </form>
      {error && <p className="error small">{error}</p>}
      {answer && (
        <>
          {answer.explanation && <p className="small">{answer.explanation}</p>}
          {answer.steps.length > 0 && (
            <ol className="assist-steps" aria-label="Suggested steps">
              {answer.steps.map((s, i) => (
                <li key={i}>
                  <span><strong>{s.label}</strong>{s.reason && <span className="muted small">{s.reason}</span>}</span>
                  {i === 0 && <>
                    <button type="button" className="btn small" onClick={() => onPreview(clean(s))} aria-label={`Preview: ${s.label}`}>Preview</button>
                    <button type="button" className="btn small" disabled={busy} onClick={() => add([s])} aria-label={`Add: ${s.label}`}>Add</button>
                  </>}
                </li>
              ))}
            </ol>
          )}
          {answer.problems.length > 0 && <p className="muted small">{answer.problems.join(". ")}</p>}
          <div className="row-actions">
            {answer.steps.length > 1 && (
              <button type="button" className="btn small primary" disabled={busy} onClick={() => add(answer.steps)}>Add all {answer.steps.length} steps</button>
            )}
            <span className="muted small">Suggested by a language model and checked by Wayfinder. Preview a step before you add it.</span>
          </div>
        </>
      )}
    </section>
  );
}
