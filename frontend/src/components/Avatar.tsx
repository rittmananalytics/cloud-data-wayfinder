const COLOURS = ["#3B47B8", "#7E3A6E", "#8A4B16", "#23784A", "#1F6F9A", "#5F4AA8"];

function initials(name: string): string {
  const words = name.replace(/@.*/, "").split(/[\s._-]+/).filter(Boolean);
  return ((words[0]?.[0] ?? "") + (words.length > 1 ? words[words.length - 1][0] : "")).toUpperCase() || "?";
}

/** A person's picture, or their initials on a colour that stays the same for the same name. */
export default function Avatar({ name, picture, me, title }: { name: string; picture?: string | null; me?: boolean; title?: string }) {
  if (picture) return <img className="avatar" src={picture} alt="" title={title} referrerPolicy="no-referrer" />;
  const n = me ? 0 : 1 + [...name].reduce((sum, c) => sum + c.charCodeAt(0), 0) % (COLOURS.length - 1);
  return <span className="avatar" style={{ background: COLOURS[n] }} aria-hidden="true" title={title}>{initials(name)}</span>;
}
