// The plates of a separated page (docs/adr/0243): shem's manifest names each plate by the
// bytes of its PDF name, and plates.json, next to the print PDF, gives the finishing roles
// (Golem root ADR 0660).
import type { PlateRole } from "./ink.ts";

export type Plate = {
  /** The PDF name's bytes in lowercase hexadecimal, as shem's manifest gives them. */
  hex: string;
  /** The name as text; bytes that are not UTF-8 are written as PDF escapes (#FF). */
  label: string;
  /** The name with every space shown, and its bytes. */
  detail: string;
  /** C, M, Y and K come first. */
  process: boolean;
};

export type Manifest = {
  width: number;
  height: number;
  page: number;
  dpi: number;
  pdfSha256: string;
  profileSha256: string;
  plates: Plate[];
};

const bytesOf = (hex: string) => Uint8Array.from(hex.match(/../g) ?? [], (b) => parseInt(b, 16));
const hexOf = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, "0")).join("");

const labelOf = (bytes: Uint8Array): string => {
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return [...bytes].map((b) => (b >= 0x21 && b <= 0x7e && b !== 0x23 ? String.fromCharCode(b) : "#" + b.toString(16).toUpperCase().padStart(2, "0"))).join("");
  }
};

const plate = (hex: string, index: number): Plate => {
  const bytes = bytesOf(hex);
  const label = labelOf(bytes);
  return {
    hex,
    label,
    detail: `${label.replace(/ /g, "␠")}（${hex.match(/../g)?.join(" ") ?? ""}）`,
    process: index < 4,
  };
};

export const parseManifest = (json: string): Manifest => {
  const m = JSON.parse(json) as Omit<Manifest, "plates"> & { plates: string[] };
  return { ...m, plates: m.plates.map(plate) };
};

/** A DIC or PANTONE name says nothing of a check against the official swatch. */
export const colorBookName = (name: string): boolean => /^\s*(DIC|PANTONE)\b/i.test(name);

export type PlateUse = { role: PlateRole; maxUm: number | null };

const ROLES: readonly PlateRole[] = ["spot", "white", "varnish", "op-varnish", "high-uv", "emboss", "pseudo-emboss", "foil", "height"];

/** plates.json for the PDF of `pdfSha256`: each plate's role by its name's bytes. */
export const platesJson = (text: string, pdfSha256: string): { roles: Map<string, PlateUse> } | { error: string } => {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return { error: "plates.json を読めませんでした。Golem で PDF を組みなおしてください" };
  }
  const v = value as { version?: unknown; pdfSha256?: unknown; plates?: unknown };
  if (v.version !== 1 || !Array.isArray(v.plates)) return { error: "plates.json の形が違います。Golem で PDF を組みなおしてください" };
  if (v.pdfSha256 !== pdfSha256) return { error: "plates.json は別の PDF のものです。Golem で PDF を組みなおしてください" };
  const roles = new Map<string, PlateUse>();
  for (const p of v.plates as { name?: unknown; role?: unknown; maxUm?: unknown }[]) {
    if (typeof p.name !== "string" || !ROLES.includes(p.role as PlateRole)) continue;
    const maxUm = typeof p.maxUm === "number" && p.maxUm > 0 ? p.maxUm : null;
    roles.set(hexOf(new TextEncoder().encode(p.name)), { role: p.role as PlateRole, maxUm });
  }
  return { roles };
};

export const ROLE_LABEL: Record<PlateRole, string> = {
  spot: "特色",
  white: "白インク",
  varnish: "ニス",
  "op-varnish": "OPニス",
  "high-uv": "高 UV",
  emboss: "エンボス",
  "pseudo-emboss": "疑似エンボス",
  foil: "箔",
  height: "高さ",
};
