import { FormEvent, useState } from "react";
import { Dialog } from "../components/ui";

/** Names a picture that was just taken, then saves it. */
export default function SnapshotDialog({ image, defaultTitle, filters, onSave, onClose }: {
  image: string; defaultTitle: string;
  /** The filters in words. */
  filters: string;
  onSave: (title: string, comment: string) => Promise<void>; onClose: () => void;
}) {
  const [title, setTitle] = useState(defaultTitle);
  const [comment, setComment] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    try {
      await onSave(title.trim(), comment.trim());
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  }
  return (
    <Dialog title="Save snapshot" onClose={onClose} className="snapshot-dialog" actions={
      <>
        <button type="button" className="btn" onClick={onClose}>Cancel</button>
        <button type="submit" form="save-snapshot" className="btn primary" disabled={busy || !title.trim()}>Save snapshot</button>
      </>
    }>
      <img className="snapshot-preview" src={image} alt="The snapshot" />
      <form id="save-snapshot" className="stack" onSubmit={submit}>
        <label className="field">Title<input value={title} onChange={(e) => setTitle(e.target.value)} required /></label>
        <label className="field">Comment<textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={2} placeholder="What does this show?" /></label>
        {filters && <p className="muted small">Taken where {filters}.</p>}
        {error && <p className="inline-error">{error}</p>}
      </form>
    </Dialog>
  );
}
