import { ChartChoices, ChartOption, CHART_LABELS, GRAINS } from "./chartPick";

/** The period that groups a date. */
export function GrainPicker({ name, value, onChange }: { name: string; value?: string; onChange: (grain: string) => void }) {
  return (
    <select value={(value ?? "").toLowerCase()} onChange={(e) => onChange(e.target.value)} aria-label={`Period for ${name}`}>
      <option value="">Automatic period</option>
      {GRAINS.map((g) => <option key={g} value={g}>By {g}</option>)}
    </select>
  );
}

/** Buttons for the chart types that suit the chosen columns. */
export default function ChartTypes({ options, option, choices, fixed = choices.fixed, onChange, children }: {
  options: ChartOption[]; option?: ChartOption; choices: ChartChoices;
  /** A saved chart that the columns alone cannot make. It stays on offer until the dialog closes. */
  fixed?: ChartChoices["fixed"];
  onChange: (c: ChartChoices) => void; children?: React.ReactNode;
}) {
  if (!options.length && !fixed) return null;
  return (
    <div className="chart-types">
      {fixed && (
        <button type="button" className={choices.fixed ? "active" : ""} onClick={() => onChange({ ...choices, fixed })}>
          {CHART_LABELS[fixed.type]} (as saved)
        </button>
      )}
      {options.map((o, i) => (
        <button type="button" key={o.type} className={!choices.fixed && o.type === option?.type ? "active" : ""}
          onClick={() => onChange({ ...choices, type: o.type, fixed: undefined })}>
          {o.label}{i === 0 ? " (suggested)" : ""}
        </button>
      ))}
      {children}
    </div>
  );
}
