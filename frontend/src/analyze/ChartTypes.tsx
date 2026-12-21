import Icon from "../components/Icon";
import { ChartChoice, ChartType } from "./charts";

const ART: Record<ChartType, string> = {
  column: "chart", bar: "bars", line: "line", area: "area", timeline: "timeline", scatter: "scatter", box: "box", pie: "donut", map: "globe", table: "table",
};

/** Every chart type as a tile. Ones that do not suit the sentence are off, and say what they need. */
export default function ChartTypes({ choices, value, onChange }: { choices: ChartChoice[]; value: ChartType; onChange: (t: ChartType) => void }) {
  return (
    <div className="chart-tiles" role="radiogroup" aria-label="Chart type">
      {choices.map((c) => (
        <button key={c.type} type="button" role="radio" aria-checked={c.type === value} disabled={!c.spec} title={c.why || undefined}
          className={c.type === value ? "active" : ""} onClick={() => onChange(c.type)}>
          <Icon name={ART[c.type]} size={20} />{c.label}
        </button>
      ))}
    </div>
  );
}
