// The plates of a separated page (docs/adr/0243): shem's manifest names each plate by the
// bytes of its PDF name, and plates.json, next to the print PDF, gives the finishing roles
// (Golem root ADR 0660).
import { esc } from "../../esc.ts";
import type { PlateRole, ShownRole } from "./ink.ts";
import { COLOR_BOOK } from "./messages.ts";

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

export type PlateUse =
  | { kind: "known"; role: PlateRole; maxUm: number | null; material: string | null }
  /** A role that the file's version does not have, as it is written (docs/adr/0367). */
  | { kind: "unknown"; text: string };

const ROLES_V1: readonly string[] = ["spot", "white", "varnish", "op-varnish", "high-uv", "emboss", "pseudo-emboss", "foil", "height"] satisfies PlateRole[];
const ROLES_V2: readonly string[] = [...ROLES_V1, ...(["deboss", "cut", "crease", "perforate"] satisfies PlateRole[])];

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v);
const isMaterial = (v: unknown): v is string | null => v === null || (typeof v === "string" && v !== "");

const MALFORMED = "error[A03069]: plates.json の形が違います。Golem で PDF を組みなおしてください";
const unknownRole = (text: string) => `warning[A03225]: plates.json の用途「${text}」を、この Aleph は知りません。Aleph を新しくしてください`;

/**
 * plates.json, of version 1 or 2 (docs/adr/0367), for the PDF of `pdfSha256`: each plate's role by its
 * name's bytes, and a note that names the roles this Aleph does not know, "" when it knows all.
 */
export const platesJson = (text: string, pdfSha256: string): { roles: Map<string, PlateUse>; note: string } | { error: string } => {
  let v: unknown;
  try {
    v = JSON.parse(text);
  } catch {
    return { error: "error[A03068]: plates.json を読めませんでした。Golem で PDF を組みなおしてください" };
  }
  if (!isRecord(v)) return { error: MALFORMED };
  const { version } = v;
  if (Number.isInteger(version) && (version as number) >= 3) {
    return { error: `error[A03071]: plates.json の version ${version} を、この Aleph は読めません。Aleph を新しくしてください` };
  }
  if ((version !== 1 && version !== 2) || !Array.isArray(v.plates)) return { error: MALFORMED };
  if (v.pdfSha256 !== pdfSha256) return { error: "error[A03070]: plates.json は別の PDF のものです。Golem で PDF を組みなおしてください" };
  const known = version === 1 ? ROLES_V1 : ROLES_V2;
  const roles = new Map<string, PlateUse>();
  const unknown = new Set<string>();
  for (const p of v.plates as unknown[]) {
    if (!isRecord(p) || typeof p.name !== "string" || typeof p.role !== "string") return { error: MALFORMED };
    const material = version === 1 ? null : p.material;
    if (!isMaterial(material)) return { error: MALFORMED };
    const maxUm = typeof p.maxUm === "number" && p.maxUm > 0 ? p.maxUm : null;
    const isKnown = known.includes(p.role);
    if (!isKnown) unknown.add(p.role);
    roles.set(
      hexOf(new TextEncoder().encode(p.name)),
      isKnown ? { kind: "known", role: p.role as PlateRole, maxUm, material } : { kind: "unknown", text: p.role },
    );
  }
  return { roles, note: [...unknown].map(unknownRole).join("\n") };
};

/** How a plate after C, M, Y and K is shown: one that plates.json does not list is a spot. */
export const shownRole = (use: PlateUse | undefined): ShownRole => (!use ? "spot" : use.kind === "known" ? use.role : "unknown");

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
  deboss: "デボス",
  cut: "切る線（刷らない線）",
  crease: "折り筋（刷らない線）",
  perforate: "ミシン目（刷らない線）",
};

const kindText = (use: PlateUse | undefined): string => {
  if (use?.kind === "unknown") return `用途不明（${use.text}）`;
  const role = use?.role ?? "spot";
  return role === "spot" ? "特色（近似表示）" : role === "white" ? "白インク（近似表示）" : `加工：${ROLE_LABEL[role]}`;
};

/** The row of plate `i` in the list of the plates; `use` is what plates.json says of it. */
export const plateRowHtml = (p: Plate, i: number, visible: boolean, use: PlateUse | undefined): string => {
  const kind = p.process ? "プロセス" : kindText(use);
  const material = !p.process && use?.kind === "known" && use.material !== null ? `<div>材料：${esc(use.material)}</div>` : "";
  const book = colorBookName(p.label) ? `<div class="ng">${esc(COLOR_BOOK)}</div>` : "";
  return `<div class="plate"><label class="check-hit"><input type="checkbox" data-plate="${i}" ${visible ? "checked" : ""}></label>`
    + `<details><summary>${esc(p.label)}</summary><div>${esc(kind)}</div>${material}<div class="hash">${esc(p.detail)}</div>${book}</details>`
    + `<button type="button" class="btn small" data-solo="${i}" title="この版だけを表示する">単独</button></div>`;
};
