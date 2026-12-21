import { useState } from "react";
import { copyText } from "../dashboards/words";

/** Text to copy, with a button that copies it. */
export default function CopyBox({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="copy-box">
      <div className="copy-head"><span>{label}</span>
        <button type="button" className="btn small" onClick={async () => setCopied(await copyText(value))}>{copied ? "Copied" : "Copy"}</button></div>
      <pre tabIndex={0} aria-label={label}>{value}</pre>
    </div>
  );
}
