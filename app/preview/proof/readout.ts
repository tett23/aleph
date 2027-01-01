// The ink readout under the pointer in the page preview (docs/adr/0323): the lines of the label,
// the pointer's place on the plates, the cache of separated pages and the button's state.
// Nothing here touches the DOM; app/preview/proof/readout-view.ts draws it.
import type { LayoutIndex } from "../layout-map.ts";
import { geometryFor, toImage } from "../page-geometry.ts";
import { densityAt, type ShownRole } from "./ink.ts";
import { platesJson, shownRole } from "./plates.ts";
import type { Key, RawSeparated } from "./readout-worker.ts";

export type { Key } from "./readout-worker.ts";

/** The plates kept for the pages already separated: 128 MiB of samples in all. */
export const CACHE_LIMIT = 134_217_728;

export const SEPARATING = "分版しています…"; // ADR 0189: not an error text
export const TRIM_UNMAPPED = "error[A03072]: 仕上がり表示の位置を版に合わせられません。通常の表示に切り替えてください";
export const SIZE_UNMAPPED = "error[A03073]: ページの画像と版の画素の数が合いません。組みなおしてから、もう一度ページを指してください";

export type Separated =
  | { kind: "ready"; key: Key; width: number; height: number; labels: string[]; roles: (ShownRole | null)[]; note: string; planes: Uint16Array[] }
  | { kind: "failed"; key: Key; message: string };

/** Newest first; `bytes` is the size of all the planes kept. */
export type Cache = { pdfSha256: string | null; entries: Separated[]; bytes: number };
export type ReadoutState = { on: false } | { on: true; cache: Cache; requested: string[] };

export const OFF: ReadoutState = { on: false };
export const turnOn = (): ReadoutState => ({ on: true, cache: { pdfSha256: null, entries: [], bytes: 0 }, requested: [] });

const id = (k: Key) => `${k.pdfSha256}/${k.page}/${k.dpi}`;
const sizeOf = (s: Separated) => (s.kind === "ready" ? s.planes.reduce((n, p) => n + p.byteLength, 0) : 0);

/** A new PDF: the pages of the old one are dropped, and its results will not be taken. */
export const setPdf = (s: ReadoutState, pdfSha256: string): ReadoutState =>
  !s.on || s.cache.pdfSha256 === pdfSha256 ? s : { on: true, cache: { pdfSha256, entries: [], bytes: 0 }, requested: [] };

/** The pointer is on the page of `key`: what to show, and the separation to ask for, if any. */
export const point = (s: ReadoutState, key: Key): { state: ReadoutState; request: Key | null; shown: Separated | null } => {
  if (!s.on || s.cache.pdfSha256 !== key.pdfSha256) return { state: s, request: null, shown: null };
  const hit = s.cache.entries.find((e) => id(e.key) === id(key));
  if (hit) {
    const entries = [hit, ...s.cache.entries.filter((e) => e !== hit)];
    return { state: { ...s, cache: { ...s.cache, entries } }, request: null, shown: hit };
  }
  if (s.requested.includes(id(key))) return { state: s, request: null, shown: null };
  return { state: { ...s, requested: [...s.requested, id(key)] }, request: key, shown: null };
};

/**
 * A separated page comes back. It is cached when it is of the current PDF; then the pages used
 * longest ago are dropped until the total fits, sparing the new page and the pointed one.
 */
export const receive = (s: ReadoutState, result: Separated, pointed: Key | null): { state: ReadoutState; accepted: boolean; dropped: Key[] } => {
  if (!s.on) return { state: s, accepted: false, dropped: [] };
  const requested = s.requested.filter((r) => r !== id(result.key));
  if (s.cache.pdfSha256 !== result.key.pdfSha256) return { state: { ...s, requested }, accepted: false, dropped: [] };
  const entries = [result, ...s.cache.entries.filter((e) => id(e.key) !== id(result.key))];
  let bytes = entries.reduce((n, e) => n + sizeOf(e), 0);
  const dropped: Key[] = [];
  const drop = (spared: Set<string>) => {
    for (let i = entries.length - 1; i >= 0 && bytes > CACHE_LIMIT; i--) {
      if (spared.has(id(entries[i].key))) continue;
      bytes -= sizeOf(entries[i]);
      dropped.push(entries[i].key);
      entries.splice(i, 1);
    }
  };
  drop(new Set([id(result.key), ...(pointed ? [id(pointed)] : [])]));
  // one page over the limit by itself is kept alone
  drop(new Set([id(result.key)]));
  return { state: { on: true, cache: { pdfSha256: s.cache.pdfSha256, entries, bytes }, requested }, accepted: true, dropped };
};

/** The Worker's page with the roles of plates.json (`platesText`, null when it cannot be read). */
export const withRoles = (raw: RawSeparated, platesText: string | null): Separated => {
  if (raw.kind === "failed") return raw;
  const { hexes, ...rest } = raw;
  if (hexes.length <= 4) return { ...rest, roles: hexes.map(() => null), note: "" };
  const r = platesJson(platesText ?? "", raw.key.pdfSha256);
  const use = (hex: string) => ("roles" in r ? r.roles.get(hex) : undefined);
  return { ...rest, roles: hexes.map((hex, i) => (i < 4 ? null : shownRole(use(hex)))), note: "error" in r ? r.error : r.note };
};

/** The lines of pixel `i`, in the form of 「分版」's 「指した画素」. */
export const readoutLines = (planes: Uint16Array[], roles: (ShownRole | null)[], labels: string[], i: number): string[] => {
  const d = densityAt(planes, roles, i);
  return [
    `C ${d.process[0]}%　M ${d.process[1]}%　Y ${d.process[2]}%　K ${d.process[3]}%　合計 ${d.total}%`,
    ...d.spots.map((s) => `特色 ${labels[s.plate]}：${s.percent}%`),
    ...d.finishing.map((s) => `加工 ${labels[s.plate]}：${s.percent}%`),
    ...d.unknown.map((s) => `用途不明 ${labels[s.plate]}：${s.percent}%`),
  ];
};

export type Size = { width: number; height: number };
export type Box = { left: number; top: number; width: number; height: number };
/** Where pixel (0, 0) of the shown image is on the plates. */
export type Offset = { kind: "normal" } | { kind: "trim"; x: number; y: number } | { kind: "unmapped"; reason: string };
export type Placement = { rect: Box; natural: Size; plates: Size; offset: Offset };
export type Hit = { kind: "pixel"; x: number; y: number; index: number } | { kind: "outside" } | { kind: "unmapped"; reason: string };

/** The trimmed image's corner on the plates of page `page` (from 0), from the layout map's boxes. */
export const trimOffset = (map: LayoutIndex | null, page: number, dpi: number): Offset => {
  const entry = map?.pages[page];
  if (!map || !entry) return { kind: "unmapped", reason: TRIM_UNMAPPED };
  const g = geometryFor({ pdfSha256: map.pdfSha256, page: page + 1, box: entry.mediaBox, dpi });
  const trim = toImage(g, entry.trimBox);
  return { kind: "trim", x: trim.left, y: trim.top };
};

/** The plates' pixel under the pointer at (clientX, clientY). */
export const hitAt = (p: Placement, clientX: number, clientY: number): Hit => {
  const { rect, natural, plates, offset } = p;
  if (!(rect.width > 0 && rect.height > 0 && natural.width > 0 && natural.height > 0)) return { kind: "outside" };
  const tx = ((clientX - rect.left) / rect.width) * natural.width;
  const ty = ((clientY - rect.top) / rect.height) * natural.height;
  if (!(tx >= 0 && ty >= 0 && tx < natural.width && ty < natural.height)) return { kind: "outside" };
  if (offset.kind === "unmapped") return offset;
  if (offset.kind === "normal" && (natural.width !== plates.width || natural.height !== plates.height)) {
    return { kind: "unmapped", reason: SIZE_UNMAPPED };
  }
  const [ox, oy] = offset.kind === "trim" ? [offset.x, offset.y] : [0, 0];
  const x = Math.floor(tx + ox);
  const y = Math.floor(ty + oy);
  if (x < 0 || y < 0 || x >= plates.width || y >= plates.height) return { kind: "unmapped", reason: TRIM_UNMAPPED };
  return { kind: "pixel", x, y, index: y * plates.width + x };
};

/** The text of the label for a separated page at a hit. */
export const readoutText = (shown: Separated, hit: Hit): string | null => {
  if (shown.kind === "failed") return shown.message;
  if (hit.kind === "outside") return null;
  if (hit.kind === "unmapped") return hit.reason;
  return [...readoutLines(shown.planes, shown.roles, shown.labels, hit.index), ...(shown.note ? [shown.note] : [])].join("\n");
};

/** The label right below the pointer, moved left or up, then clamped, to stay in the pane. */
export const labelPlace = (pointer: { x: number; y: number }, size: Size, pane: Box, gap = 12): { left: number; top: number } => {
  const right = pane.left + pane.width;
  const bottom = pane.top + pane.height;
  const left = pointer.x + gap + size.width > right ? pointer.x - gap - size.width : pointer.x + gap;
  const top = pointer.y + gap + size.height > bottom ? pointer.y - gap - size.height : pointer.y + gap;
  return {
    left: Math.max(pane.left, Math.min(left, right - size.width)),
    top: Math.max(pane.top, Math.min(top, bottom - size.height)),
  };
};
