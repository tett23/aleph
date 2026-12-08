// A small reader of tags for the tests (the app reads with DOMParser): enough
// to give the sanitizer the trees a browser would give it. Only tests import it.
import type { XNode } from "./xhtml.ts";

const decode = (s: string) =>
  s.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, e: string) =>
    e[0] === "#" ? String.fromCodePoint(e[1] === "x" || e[1] === "X" ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ({ amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" } as Record<string, string>)[e.toLowerCase()],
  );
const VOID = new Set(["br", "hr", "img", "meta", "link", "base", "embed"]);

export const parseTags = (src: string): XNode[] => {
  const root: XNode & { kind: "el" } = { kind: "el", tag: "#root", attrs: [], children: [] };
  const stack = [root];
  const re = /<\/([a-zA-Z][\w:-]*)\s*>|<([a-zA-Z][\w:-]*)((?:\s*\/?\s*[^\s=>/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*(\/?)>|([^<]+|<)/g;
  for (const m of src.matchAll(re)) {
    const top = stack[stack.length - 1];
    if (m[1]) {
      const i = stack.map((n) => n.tag).lastIndexOf(m[1].toLowerCase());
      if (i > 0) stack.length = i;
    } else if (m[2]) {
      const attrs: [string, string][] = [...m[3].matchAll(/([^\s=>/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)].map((a) => [a[1].toLowerCase(), decode(a[2] ?? a[3] ?? a[4] ?? "")]);
      const el: XNode & { kind: "el" } = { kind: "el", tag: m[2].toLowerCase(), attrs, children: [] };
      top.children.push(el);
      if (!m[4] && !VOID.has(el.tag)) stack.push(el);
    } else top.children.push({ kind: "text", text: decode(m[5]) });
  }
  return root.children;
};

/** The elements of the trees, every one. */
export const elementsOf = (nodes: XNode[]): (XNode & { kind: "el" })[] =>
  nodes.flatMap((n) => (n.kind === "el" ? [n, ...elementsOf(n.children)] : []));

/** The names of the elements and attributes in the HTML, sorted. */
export const tagNames = (html: string): string[] =>
  elementsOf(parseTags(html))
    .flatMap((n) => [`<${n.tag}>`, ...n.attrs.map(([k]) => `@${k}`)])
    .sort();
