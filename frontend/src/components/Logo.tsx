/** The Wayfinder mark: an open ring with a compass needle. Colours follow the identity sheet. */
export function Mark({ size = 24, ink = "currentColor", accent = "#4F60FF", bg = "#FFFFFF" }: {
  size?: number; ink?: string; accent?: string; bg?: string;
}) {
  return (
    <svg width={size} height={size} viewBox="0 0 96 96" aria-hidden="true" className="wf-mark">
      <path d="M81.14 33.93A36 36 0 1 1 62.07 14.86" fill="none" stroke={ink} strokeWidth="9" strokeLinecap="round" />
      <g transform="rotate(45 48 48)">
        <path d="M48 4L59 48H37Z" fill={accent} stroke={accent} strokeWidth="3" strokeLinejoin="round" />
        <path d="M37 48H59L48 72Z" fill={ink} stroke={ink} strokeWidth="3" strokeLinejoin="round" />
        <circle cx="48" cy="48" r="4" fill={bg} />
      </g>
    </svg>
  );
}

/** Mark and lower-case wordmark ("cloud data wayfinder"; the prefix is lighter). `reversed` is for the dark header. */
export default function Logo({ size = 24, reversed = false }: { size?: number; reversed?: boolean }) {
  return (
    <span className="wf-logo" style={{ fontSize: Math.round(size * 0.875) }}>
      <Mark size={size} ink={reversed ? "#FFFFFF" : "#181B25"} accent={reversed ? "#8D99FF" : "#4F60FF"}
        bg={reversed ? "#1F2433" : "#FFFFFF"} />
      <span className="wf-wordmark"><span className="wf-prefix">cloud data </span>wayfinder</span>
    </span>
  );
}
