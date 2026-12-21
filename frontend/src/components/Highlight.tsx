import { Fragment } from "react";

const escape = (t: string) => t.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Wraps each case-insensitive match of ``term``, or of each word in it, in <mark>. */
export default function Highlight({ text, term, words }: { text: string; term: string; words?: boolean }) {
  const t = term.trim();
  if (!t) return <>{text}</>;
  const parts = text.split(new RegExp(`(${words ? t.split(/\s+/).map(escape).join("|") : escape(t)})`, "ig"));
  return <>{parts.map((p, i) => (i % 2 === 1 ? <mark key={i}>{p}</mark> : <Fragment key={i}>{p}</Fragment>))}</>;
}
