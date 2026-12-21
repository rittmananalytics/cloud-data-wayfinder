import { plural, TransformPreview, TransformStep } from "../api";
import { enrichOutputs } from "./ShapeEditor";

/** Columns that a step writes, so the grid can tint them. */
export function touched(step: TransformStep | null | undefined): string[] {
  if (!step) return [];
  const p = step.params ?? {};
  switch (step.kind) {
    case "filter": case "validate": case "dedupe": case "aggregate": case "delete_attribute": return [];
    case "flatten": return ((p.fields as { name: string }[]) ?? []).map((f) => f.name);
    case "predict": return [p.mode === "fill" ? String(p.label ?? "") : step.new_attribute || `predicted_${p.label ?? ""}`];
    case "join": return ((p.columns as string[]) ?? []).map((c) => `${p.prefix ?? ""}${c}`);
    case "enrich": return enrichOutputs(String(p.method ?? ""), String(p.name || p.source || ""));
    case "extract": return [p.mode === "fill" ? String(p.target ?? "") : step.new_attribute || ""].filter(Boolean);
    default: return [step.new_attribute || step.attribute || ""].filter(Boolean);
  }
}

/** What a step did to the sample, such as "38 rows removed". */
export function effectText(step: TransformStep | undefined, effect: TransformPreview["effect"]): string {
  if (!step || !effect) return "";
  const rows = (n: number) => plural(n, "row");
  if (effect.removed !== undefined && step.kind === "validate") return `${rows(effect.removed)} ${effect.removed === 1 ? "fails" : "fail"} the check`;
  if (effect.removed !== undefined && step.kind === "dedupe") return `${plural(effect.removed, "duplicate row")} removed`;
  if (effect.records_after !== undefined) return `${rows(effect.records_before ?? 0)} became ${rows(effect.records_after)}`;
  if (effect.removed !== undefined) return `${rows(effect.removed)} removed`;
  if (effect.filled !== undefined) return `${plural(effect.filled, "cell")} filled`;
  if (effect.changed !== undefined) return `${plural(effect.changed, "cell")} changed`;
  return "";
}
