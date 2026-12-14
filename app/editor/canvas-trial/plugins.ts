// What the plugins of ctx.editorPlugins add to the Canvas editor (docs/adr/0236): their
// commands before the editor's own, their hovers, and the stops a decoration layer covers.
import type { EditorCommands, EditorPlugin, SymbolHover } from "../types.ts";

/** The editor's commands with the plugins' in front: a plugin's key with the id runs first, as in the regular editor. */
export const canvasCommands = (plugins: readonly EditorPlugin[], own: { has: (id: string) => boolean; run: (id: string) => boolean }): EditorCommands => ({
  hasCommand: (id) => plugins.some((plugin) => plugin.keys?.some((key) => key.id === id)) || own.has(id),
  command: (id) => {
    for (const plugin of plugins) for (const key of plugin.keys ?? []) if (key.id === id && key.run()) return true;
    return own.run(id);
  },
});

/**
 * Every plugin's hover at a position, joined; null when none has one. The texts are joined into one, and the
 * definitions of the first hover that has some come below them (docs/adr/0277).
 */
export const joinHovers = async (plugins: readonly EditorPlugin[], pos: number): Promise<string | SymbolHover | null> => {
  const found = await Promise.all(plugins.map((plugin) => plugin.hover?.(pos).catch(() => null) ?? null));
  const texts = found.flatMap((hover) => typeof hover === "string" ? [hover] : hover?.text ? [hover.text] : []).filter(Boolean);
  const text = texts.length ? texts.join("\n\n") : null;
  const symbol = found.find((hover): hover is SymbolHover => typeof hover === "object" && !!hover?.definitions.length);
  return symbol ? { text, definitions: symbol.definitions, excerpt: symbol.excerpt } : text;
};

type Stop = { x: number; y: number; offset: number };

/** The first and the last stop of a visual line inside [from, to]; null when the range does not cover a character of it. */
export const layerSegments = (stops: readonly Stop[], from: number, to: number): { from: Stop; to: Stop } | null => {
  const first = stops.findIndex((stop) => stop.offset >= from);
  if (first < 0 || stops[first].offset >= to) return null;
  const start = stops[first];
  const after = stops.findIndex((stop) => stop.offset >= to);
  const end = after < 0 ? stops[stops.length - 1] : stops[after];
  return end.offset > start.offset ? { from: start, to: end } : null;
};
