import { ReactNode } from "react";

/** A row of choices drawn as one control. */
export default function Seg<T extends string>({ label, items, value, onChange }: {
  label: string;
  items: { id: T; label: ReactNode }[];
  value: T;
  onChange: (id: T) => void;
}) {
  return (
    <div className="segmented" role="tablist" aria-label={label}>
      {items.map((i) => (
        <button key={i.id} type="button" role="tab" aria-selected={i.id === value} className={i.id === value ? "active" : ""}
          onClick={() => onChange(i.id)}>{i.label}</button>
      ))}
    </div>
  );
}
