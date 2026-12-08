// Remote images taken out of a diagram Mermaid drew (docs/adr/0047): an
// `image` with an external href, and an `img` in a label with an external src.
// Every href, xlink:href and src of the element is read, quoted or not
// (docs/adr/0208). The CSP's img-src stops what this misses.

const remote = (v: string) => /^\s*([a-z][a-z0-9+.-]*:|\/\/)/i.test(v) && !/^\s*data:/i.test(v);

/** An attribute's value in double quotes, single quotes, or none (up to a space or `>`, as the HTML parser reads it). */
const ATTR = /(?:^|[\s"'/])(?:xlink:href|href|src)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>][^\s>]*))/gi;

/** Whether any of the start tag's image attributes points outside. */
const anyRemote = (tag: string) => [...tag.matchAll(ATTR)].some((a) => remote(a[1] ?? a[2] ?? a[3] ?? ""));

/** The inside of a start tag: quoted values may hold `>`. */
const INSIDE = String.raw`(?:[^>"']|"[^"]*"|'[^']*')*`;
/** An image closed by `/>`, an image with its content, or a start tag alone. */
const IMAGE = new RegExp(String.raw`(<image\b${INSIDE}\/>)|(<image\b${INSIDE}>)([\s\S]*?)<\/image>|(<image\b${INSIDE}>)`, "gi");
const IMG = new RegExp(String.raw`<img\b${INSIDE}>`, "gi");

export const stripRemoteImages = (svg: string): string =>
  svg
    .replace(IMAGE, (m, closed?: string, open?: string, content?: string, alone?: string) => {
      const start = closed ?? open ?? alone ?? m;
      if (anyRemote(start)) return "";
      return open !== undefined ? `${open}${stripRemoteImages(content ?? "")}</image>` : m;
    })
    .replace(IMG, (m) => (anyRemote(m) ? "" : m));
