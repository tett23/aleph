/** What decides the font of one glyph of the Canvas editor. */
export type GlyphClass = {
  /** The lexical class of the glyph's token ("t-code-block", "t-heading", …), or "". */
  className: string;
  /** The Golem LSP's semantic class ("cmd", "heading", …), if any. */
  semanticClass?: string;
  /** Whether this glyph belongs to a URL value. */
  url?: boolean;
  /** Whether the file is a code file (Emet, TOML, …) rather than prose. */
  code: boolean;
  fontSize: number;
  codeFontSize: number;
  /** Whether the code-block font has loaded. */
  codeBlockReady: boolean;
};

/**
 * The CSS font of one glyph. Only the inside of a code block takes the code-block font, at the
 * size of the text around it; until the font has loaded it takes the fallback (docs/adr/0148).
 * `property` reads a custom property of the theme.
 */
export const glyphFont = (glyph: GlyphClass, property: (name: string) => string): string => {
  const { className, semanticClass, code } = glyph;
  const size = code ? glyph.codeFontSize : glyph.fontSize;
  if (className === "t-code-block") {
    const family = property(glyph.codeBlockReady ? "--code-block-font" : "--code-block-fallback");
    return `${property("--code-block-weight")} ${size}px ${family}`;
  }
  const monoFamily = () => property(glyph.codeBlockReady ? "--mono" : "--code-block-fallback");
  if (glyph.url && !code && className !== "t-code") return `${size}px ${monoFamily()}`;
  const monospace = ["t-cmd", "t-expr", "t-keyword", "t-string", "t-code"].includes(className)
    || semanticClass === "cmd" || semanticClass === "expr";
  const family = monospace || code ? monoFamily() : property("--body");
  return (semanticClass === "heading" || className === "t-heading" || className === "t-strong"
    ? "600 " : className === "t-em" ? "italic " : "")
    + size * (monospace && !code && className !== "t-code" ? .86 : 1) + "px " + family;
};
