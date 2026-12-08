// Links clicked in a preview never move the window (docs/adr/0044): `#…` jumps
// inside, http(s) opens in the browser after asking, wikilinks open in Aleph,
// and everything else does nothing.

export type LinkAction = { kind: "jump"; id: string } | { kind: "browser"; url: string } | { kind: "aleph" } | { kind: "none" };

const squeeze = (v: string) => v.replace(/[\x00-\x20\x7f]/g, "");

export const linkAction = (href: string | null, wikilink: boolean): LinkAction => {
  if (wikilink) return { kind: "aleph" };
  if (!href) return { kind: "none" };
  const h = squeeze(href);
  if (h.startsWith("#")) {
    const raw = h.slice(1);
    if (!raw) return { kind: "none" };
    try {
      return { kind: "jump", id: decodeURIComponent(raw) };
    } catch {
      return { kind: "jump", id: raw };
    }
  }
  return /^https?:\/\//i.test(h) ? { kind: "browser", url: href.trim() } : { kind: "none" };
};

/** A link in HTML or SVG: an SVG `<a>` may carry only `xlink:href`, in the XLink namespace (docs/adr/0208). */
export const LINK = "a[href], a[*|href], a.wikilink";
const XLINK = "http://www.w3.org/1999/xlink";

/** The link's href; without one in no namespace, the XLink one. */
export const hrefOf = (a: Element): string | null => a.getAttribute("href") ?? a.getAttributeNS(XLINK, "href");

/** Catches the clicks on links in every window, and window.open. */
export const guardLinks = (open: (url: string) => Promise<void>, confirm: (title: string, ok: string) => Promise<boolean>) => {
  window.open = () => null;
  document.addEventListener("auxclick", (e) => {
    if ((e.target as Element).closest?.(LINK)) e.preventDefault();
  });
  document.addEventListener("click", (e) => {
    const a = (e.target as Element).closest?.(LINK);
    if (!a) return;
    e.preventDefault();
    const act = linkAction(hrefOf(a), a.classList.contains("wikilink"));
    if (act.kind === "jump") {
      const scope = a.closest(".pview") ?? document;
      const to = [...scope.querySelectorAll<HTMLElement>("[id]")].find((el) => el.id === act.id);
      to?.scrollIntoView({ block: "start" });
    } else if (act.kind === "browser") {
      void confirm(`ブラウザで開きますか：${act.url}`, "開く").then((yes) => (yes ? open(act.url) : undefined));
    }
  });
};
