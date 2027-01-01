import { test } from "node:test";
import assert from "node:assert/strict";
import { hrefOk, resanitize, sanitize, xhtmlPath } from "./xhtml.ts";
import { elementsOf, parseTags as parse } from "./test-tags.ts";
import { plainHtml } from "./plain.ts";

test("ADR 0113 A1: the chapter path follows the HTML build's output extension", () => {
  assert.equal(xhtmlPath("/c/html/build/html", "/w/p", "/w/p/chapters/01.gm", "html"), "/c/html/build/html/chapters/01.html");
  assert.equal(xhtmlPath("/c/html/build/html", "/w/p", "/w/p/chapters/01.gm", "xhtml"), "/c/html/build/html/chapters/01.xhtml");
});

const place = { dir: "/w/p/build/html/chapters", root: "/w/p/build/html" };
const clean = (src: string) => sanitize(parse(src), place);

const doc = `<h1 id="h-1-37" epub:type="title"><span class="number">第一章</span>　霧笛</h1>
<p><ruby>霧笛<rp>（</rp><rt>むてき</rt><rp>）</rp></ruby>は三度鳴り。残りは12リットル。<a href="#fn-1"><sup>1</sup></a></p>
<script>alert(1)</script>
<table><thead><tr><th colspan="2">a</th></tr></thead><tbody><tr><td rowspan="1">b</td></tr></tbody></table>
<figure><img src="../images/lighthouse.png" alt="灯台" onerror="x()"/><figcaption>灯台</figcaption></figure>
<details open=""><summary>注</summary><p>中身</p></details>`;

test("headings, ruby, tables, figures, footnote links and folding stay", () => {
  const { html } = clean(doc);
  assert.match(html, /^<h1 id="h-1-37" data-epub-type="title"><span class="number">第一章<\/span>　霧笛<\/h1>/);
  assert.match(html, /<ruby>霧笛<rp>（<\/rp><rt>むてき<\/rt><rp>）<\/rp><\/ruby>/);
  assert.match(html, /<a href="#fn-1"><sup>1<\/sup><\/a>/);
  assert.match(html, /<table><thead><tr><th colspan="2">a<\/th><\/tr><\/thead><tbody><tr><td rowspan="1">b<\/td><\/tr><\/tbody><\/table>/);
  assert.match(html, /<figure><img alt="灯台" data-src="\/w\/p\/build\/html\/images\/lighthouse.png"><figcaption>灯台<\/figcaption><\/figure>/);
  assert.match(html, /<details open=""><summary>注<\/summary><p>中身<\/p><\/details>/);
  assert.doesNotMatch(html, /script|alert|onerror/);
});

test("the images it refers to are the absolute paths under build/html", () => {
  assert.deepEqual(clean(doc).images, ["/w/p/build/html/images/lighthouse.png"]);
});

test("the payloads of the audit leave nothing that runs", () => {
  const payloads = [
    `<img src=x onerror=alert(1)>`,
    `<svg/onload=alert(1)>`,
    `<a href='javascript:alert(1)'>x</a>`,
    `<a href="&#106;avascript:alert(1)">x</a>`,
    `<a href="java&#x09;script:alert(1)">x</a>`,
    `<a href=" JAVASCRIPT:alert(1)">x</a>`,
    `<a href="data:text/html,<script>alert(1)</script>">x</a>`,
    `<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
    `<object data="javascript:alert(1)"></object>`,
    `<embed src="x.swf">`,
    `<script>alert(1)</script>`,
    `<p style="background:url(javascript:alert(1))">x</p>`,
    `<form action="https://e.example"><input></form>`,
    `<base href="https://e.example/">`,
    `<p onclick="alert(1)" onmouseover='alert(1)'>x</p>`,
    `<math><mtext><script>alert(1)</script></mtext></math>`,
  ];
  for (const p of payloads) {
    const { html } = clean(p);
    assert.doesNotMatch(html, /<(script|svg|iframe|object|embed|form|base|style|input|math)\b|\bon\w+=|javascript:|srcdoc|style=|data:/i, p);
  }
});

test("text and attribute values are escaped again", () => {
  const { html } = clean(`<p title="a&quot;b">&lt;script&gt;x</p>`);
  assert.equal(html, `<p title="a&quot;b">&lt;script&gt;x</p>`);
});

test("other tags keep only their text; dropped tags lose their contents", () => {
  assert.equal(clean(`<p><font color="red">赤</font><u>下</u></p>`).html, `<p>赤下</p>`);
  assert.equal(clean(`<p>a<style>p{}</style><script>x()</script>b</p>`).html, `<p>ab</p>`);
});

test("links keep #, relative paths and http(s)", () => {
  const hrefs = (src: string) => clean(src).html;
  assert.equal(hrefs(`<a href="#a">x</a>`), `<a href="#a">x</a>`);
  assert.equal(hrefs(`<a href="02.xhtml#a">x</a>`), `<a href="02.xhtml#a">x</a>`);
  assert.equal(hrefs(`<a href="https://example.com/">x</a>`), `<a href="https://example.com/">x</a>`);
  assert.equal(hrefs(`<a href="mailto:a@example.com">x</a>`), `<a>x</a>`);
  assert.equal(hrefs(`<a href="//example.com/">x</a>`), `<a>x</a>`);
  assert.equal(hrefs(`<a href="/etc/passwd">x</a>`), `<a>x</a>`);
});

test("images outside build/html are dropped and show their alt text", () => {
  for (const src of ["../../../secret.png", "/etc/passwd", "https://example.com/a.png", "file:///etc/passwd", "data:image/png;base64,AAAA"]) {
    const r = clean(`<img src="${src}" alt="図">`);
    assert.equal(r.html, `<span class="img-alt">図</span>`, src);
    assert.deepEqual(r.images, []);
  }
  assert.deepEqual(clean(`<img src="./a.png">`).images, ["/w/p/build/html/chapters/a.png"]);
});

test("no body, nothing", () => {
  assert.deepEqual(sanitize([], place), { html: "", images: [] });
});

test("where golem build puts a chapter's XHTML", () => {
  assert.equal(xhtmlPath("/c/html/build/html", "/w/p", "/w/p/chapters/01.gm"), "/c/html/build/html/chapters/01.xhtml");
});

// The separate preview window checks the HTML it receives again (docs/adr/0208).
const again = (html: string, workspace = "/w") => resanitize(parse(html), workspace);
const KEPT_TAGS = new Set([
  "section", "div", "p", "span", "h1", "h2", "h3", "h4", "h5", "h6", "a", "em", "strong", "i", "b",
  "ruby", "rt", "rp", "br", "hr", "ul", "ol", "li", "blockquote", "pre", "code",
  "table", "thead", "tbody", "tr", "th", "td", "figure", "figcaption", "img", "sup", "sub", "small",
  "details", "summary",
]);
const ALLOWED = new Set(["class", "id", "lang", "dir", "title", "alt", "colspan", "rowspan", "data-epub-type", "href", "open", "data-src"]);
/** I4: only kept tags and allowed attributes, no src, data-src under the workspace, href by hrefOk. */
const checkI4 = (html: string, workspace = "/w") => {
  for (const el of elementsOf(parse(html))) {
    assert.ok(KEPT_TAGS.has(el.tag), `tag ${el.tag} in ${html}`);
    for (const [k, v] of el.attrs) {
      assert.ok(ALLOWED.has(k), `attribute ${k} in ${html}`);
      if (k === "href") assert.ok(el.tag === "a" && hrefOk(v), `href ${v}`);
      if (k === "open") assert.equal(el.tag, "details");
      if (k === "data-src") assert.ok(el.tag === "img" && v.startsWith(`${workspace}/`) && !v.split("/").includes(".."), `data-src ${v}`);
    }
  }
};

test("ADR 0208 I4: script, onclick and javascript: links are removed", () => {
  const out = again(`<p onclick="x()">a<script>alert(1)</script><a href="javascript:x" class="k">b</a></p>`);
  assert.equal(out, `<p>a<a class="k">b</a></p>`);
  checkI4(out);
});

test("ADR 0208 I4: an img with src loses it and shows its alt text", () => {
  assert.equal(again(`<img src="https://e/a.png" alt="図">`), `<span class="img-alt">図</span>`);
  assert.equal(again(`<img src="https://e/a.png" data-src="/w/p/build/html/a.png" alt="図">`), `<img alt="図" data-src="/w/p/build/html/a.png">`);
});

test("ADR 0208 I4: data-src outside the workspace becomes img-alt", () => {
  assert.equal(again(`<img alt="a" data-src="/etc/passwd">`), `<span class="img-alt">a</span>`);
  assert.equal(again(`<img alt="a" data-src="/w/../x.png">`), `<span class="img-alt">a</span>`);
  assert.equal(again(`<img alt="a" data-src="/wx/a.png">`), `<span class="img-alt">a</span>`);
  assert.equal(again(`<img alt="a" data-src="p/a.png">`), `<span class="img-alt">a</span>`);
  assert.equal(again(`<img alt="a" data-src="/w/p/a.png">`, ""), `<span class="img-alt">a</span>`);
  assert.equal(again(`<img alt="a" data-src="/w/p/build/html/a.png">`), `<img alt="a" data-src="/w/p/build/html/a.png">`);
  assert.equal(again(`<img alt="a" data-src="/w/p/build/html/a.png">`, "/w/"), `<img alt="a" data-src="/w/p/build/html/a.png">`);
});

test("ADR 0208 I4: the audit's payloads leave only kept tags and allowed attributes", () => {
  const payloads = [
    `<img src=x onerror=alert(1)>`, `<svg/onload=alert(1)>`, `<a href='javascript:alert(1)'>x</a>`,
    `<a href="java&#x09;script:alert(1)">x</a>`, `<a href="data:text/html,x">x</a>`, `<iframe srcdoc="<script>alert(1)</script>"></iframe>`,
    `<object data="javascript:alert(1)"></object>`, `<p style="color:red" data-x="1" src="a">x</p>`, `<details open="open" onToggle="x()"><summary>s</summary></details>`,
    `<a href="#a" open="">x</a>`, `<span data-src="/w/a.png">x</span>`, `<math><mtext><script>alert(1)</script></mtext></math>`,
  ];
  for (const p of payloads) checkI4(again(p));
  assert.equal(again(`<details open="open"><summary>s</summary></details>`), `<details open=""><summary>s</summary></details>`);
  assert.equal(again(`<span data-src="/w/a.png">x</span>`), `<span>x</span>`);
});

test("ADR 0208 I5: what sanitize gives comes back the same", () => {
  const inputs = [
    doc,
    `<p title="a&quot;b">&lt;script&gt;x</p>`,
    `<p><font color="red">赤</font><u>下</u></p>`,
    `<a href="#a">x</a><a href="02.xhtml#a">x</a><a href="https://example.com/">x</a><a href="mailto:a@example.com">x</a>`,
    `<img src="../../../secret.png" alt="図"><img src="./a.png">`,
    `<h2 epub:type="chapter">見出し</h2><details open=""><summary>注</summary><p>中身</p></details>`,
  ];
  for (const src of inputs) {
    const { html } = clean(src);
    assert.equal(again(html), html, src);
    checkI4(html);
  }
});

test("ADR 0208 I5: what plainHtml gives comes back the same", () => {
  const html = plainHtml("@import a.emet as a\n\n# 霧笛 <b>\n\n一行目 \"'&\n二行目\n\n@page-break\n\n- 項目\n");
  assert.match(html, /plain-break/);
  assert.equal(again(html), html);
});

test("ADR 0208 I8: hrefOk takes #, relative and http(s) only", () => {
  assert.ok(hrefOk("#a") && hrefOk("a/b.html") && hrefOk("https://e/") && hrefOk("http://e/"));
  for (const v of ["java\tscript:alert(1)", "\x01javascript:1", "mailto:a@e", "//e/", "/etc/passwd", "data:text/html,x", "vbscript:x"]) assert.equal(hrefOk(v), false, v);
});

test("ADR 0377 I8: another window keeps the images of its workspace and of the previews, and no others", () => {
  const previews = "/cache/page-preview/0a/html/build/html";
  const img = (path: string) => `<img alt="図" data-src="${path}">`;
  const kept = (path: string, ...roots: string[]) => resanitize(parse(img(path)), "/w", ...roots) === img(path);
  assert.equal(kept(`${previews}/images/a.png`, previews), true);
  assert.equal(kept("/w/p/images/a.png", previews), true);
  for (const path of [
    "/cache/page-preview/0a/html/build/a.png", "/cache/page-preview/0b/html/build/html/a.png", `${previews}-x/a.png`,
    `${previews}/../a.png`, previews, "/etc/a.png", "images/a.png",
  ]) assert.equal(kept(path, previews), false, path);
  assert.equal(kept(`${previews}/images/a.png`), false, "the folder is not known");
});
