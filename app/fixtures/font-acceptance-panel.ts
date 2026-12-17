import { mountFontBatchInspector } from "../font-batch-inspect.ts";
import { mountKtavCompose } from "../library-ktav-compose.ts";
import { mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectTriggerElement } from "../ui/select-menu.ts";
import { fontAcceptanceClient } from "./font-acceptance-protocol.ts";

export function panel({root, port}: {root: HTMLElement; port: MessagePort}) {
  const call = fontAcceptanceClient(port);
  root.innerHTML = `<main class="font-acceptance-content">
    <section aria-labelledby="font-acceptance-glyph-title">
      <h2 id="font-acceptance-glyph-title">字形の検証</h2>
      <form data-glyph-search>
        <label>カタログの書体名 <input name="query" type="search" required></label>
        <button type="submit">検索</button>
        <label>書体 ${selectMenuHtml({ attrs: "data-glyph-font", options: [{ value: "", label: "書体を選択" }] })}</label>
        <button type="button" data-glyph-open disabled>字形を開く</button>
      </form>
      <p role="status" data-glyph-status></p>
    </section>
    <div data-font-compose></div>
    <p role="status" data-composed-font></p>
  </main>`;
  mountSelectMenus(root);
  const form = root.querySelector<HTMLFormElement>("[data-glyph-search]")!;
  const select = root.querySelector<SelectTriggerElement>("[data-glyph-font]")!;
  const open = root.querySelector<HTMLButtonElement>("[data-glyph-open]")!;
  const status = root.querySelector<HTMLElement>("[data-glyph-status]")!;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const inspector = mountFontBatchInspector(root, id => call("inspect", {id}));
  let foundFonts: { id: string; family: string; style: string }[] = [];
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const query = String(new FormData(form).get("query") ?? "").trim();
    if (!query || submit.disabled) return;
    submit.disabled = true;
    open.disabled = true;
    foundFonts = [];
    setSelectOptions(select, [{ value: "", label: "書体を選択" }], "");
    status.textContent = "カタログを検索しています。";
    try {
      const {fonts} = await call("search", {query, source: "catalog"});
      foundFonts = fonts;
      setSelectOptions(
        select,
        [
          { value: "", label: "書体を選択" },
          ...fonts.map((font) => ({ value: font.id, label: `${font.family} ${font.style}` })),
        ],
        fonts.length === 1 ? fonts[0].id : "",
      );
      open.disabled = !select.value;
      status.textContent = `${fonts.length} 件の書体が見つかりました。`;
    } catch (error) {
      status.textContent = String(error);
    } finally {
      submit.disabled = false;
    }
  });
  select.addEventListener("change", () => { open.disabled = !select.value; });
  open.addEventListener("click", () => {
    const matched = foundFonts.find((f) => f.id === select.value);
    inspector.open(select.value, matched ? `${matched.family} ${matched.style}` : select.value);
  });
  mountKtavCompose(root.querySelector<HTMLElement>("[data-font-compose]")!, {
    search: async (query, origin) => (await call("search", {query, source: origin === "local" ? "import" : origin})).fonts,
    searchEmoji: (query, origin) => call("searchEmoji", {query, source: origin === "local" ? "import" : origin}),
    searchEmojiPreview: () => call("searchEmoji", {query: "", source: "local-preview"}),
    renderEmojiPreview: (id, text) => call("render", {id, text}),
    compose: async recipe => ({font: await call("compose", {recipe})}),
    onCreated: path => { root.querySelector("[data-composed-font]")!.textContent = path; },
  });
}
