import type { Language } from "../../app/editor/prototype-engine/engine.ts";
import type { SampleSize } from "../../app/editor/prototype-engine/samples.ts";

export type Conditions = {
  commit: string;
  runner: string;
  platform: string;
  webkit: string;
  language: Language;
  size: SampleSize["name"];
  vertical: boolean;
  inputHash: string;
  characters: number;
  bytes: number;
  viewport: { width: number; height: number; scale: number };
  font: { family: string; size: number; lineHeight: number; samples: number[] };
};

export type Metrics = {
  openMs?: number;
  inputMedianMs?: number;
  inputP95Ms?: number;
  pageMs?: number;
  memoryBytes?: number;
};

export type Side = { conditions: Conditions; metrics: Metrics; reasons: string[] };
export type Pair = {
  conditions: Conditions;
  canvas?: Side;
  prototype?: Side;
  status: "measured" | "unjudged";
  timingChecks?: { inputP95?: boolean; open?: boolean };
  reasons: string[];
};

const conditionNames: (keyof Conditions)[] = [
  "commit", "runner", "platform", "webkit", "language", "size", "vertical",
  "inputHash", "characters", "bytes", "viewport", "font",
];
const metricNames: (keyof Metrics)[] = ["openMs", "inputMedianMs", "inputP95Ms", "pageMs", "memoryBytes"];

const valid = (value: number | undefined) => value !== undefined && Number.isFinite(value) && value >= 0;
const verdict = (left: number | undefined, right: number | undefined) =>
  left !== undefined && right !== undefined && right <= left;

export function compare(conditions: Conditions, canvas?: Side, prototype?: Side): Pair {
  const reasons = ([
    ["canvas", canvas], ["prototype", prototype],
  ] as const).flatMap(([name, side]) => {
    if (!side) return [`${name}: no measurement`];
    const mismatch = conditionNames.filter(key => JSON.stringify(conditions[key]) !== JSON.stringify(side.conditions[key]));
    const missing = metricNames.filter(key => !valid(side.metrics[key]));
    return [
      ...side.reasons.map(reason => `${name}: ${reason}`),
      ...mismatch.map(key => `${name}: ${key} mismatch`),
      ...missing.map(key => `${name}: no valid ${key}`),
    ];
  });
  const pair = { conditions, canvas, prototype, reasons };
  if (reasons.length || !canvas || !prototype) return { ...pair, status: "unjudged" };
  const timingChecks: NonNullable<Pair["timingChecks"]> = {};
  if (conditions.size !== "xlarge") timingChecks.inputP95 = verdict(canvas.metrics.inputP95Ms, prototype.metrics.inputP95Ms);
  if (conditions.size === "large") timingChecks.open = verdict(canvas.metrics.openMs, prototype.metrics.openMs);
  return { ...pair, status: "measured", timingChecks };
}
