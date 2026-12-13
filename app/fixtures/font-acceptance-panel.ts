import { mountFontBatchInspector } from "../font-batch-inspect.ts";
import { mountKtavCompose } from "../library-ktav-compose.ts";
import { fontAcceptanceClient } from "./font-acceptance-protocol.ts";

export function panel({root, port}: {root: HTMLElement; port: MessagePort}) {
  const call = fontAcceptanceClient(port);
  root.innerHTML = `<main class="font-acceptance-content">
    <section aria-labelledby="font-acceptance-glyph-title">
      <h2 id="font-acceptance-glyph-title">字形の検証</h2>
      <form data-glyph-search>
        <label>カタログの書体名 <input name="query" type="search" required></label>
        <button type="submit">検索</button>
        <label>書体 <select data-glyph-font><option value="">書体を選択</option></select></label>
        <button type="button" data-glyph-open disabled>字形を開く</button>
      </form>
      <p role="status" data-glyph-status></p>
    </section>
    <div data-font-compose></div>
    <p role="status" data-composed-font></p>
  </main>`;
  const form = root.querySelector<HTMLFormElement>("[data-glyph-search]")!;
  const select = root.querySelector<HTMLSelectElement>("[data-glyph-font]")!;
  const open = root.querySelector<HTMLButtonElement>("[data-glyph-open]")!;
  const status = root.querySelector<HTMLElement>("[data-glyph-status]")!;
  const submit = form.querySelector<HTMLButtonElement>("button[type=submit]")!;
  const inspector = mountFontBatchInspector(root, id => call("inspect", {id}));
  form.addEventListener("submit", async event => {
    event.preventDefault();
    const query = String(new FormData(form).get("query") ?? "").trim();
    if (!query || submit.disabled) return;
    submit.disabled = true;
    open.disabled = true;
    select.replaceChildren(new Option("書体を選択", ""));
    status.textContent = "カタログを検索しています。";
    try {
      const {fonts} = await call("search", {query, source: "catalog"});
      for (const font of fonts) select.add(new Option(`${font.family} ${font.style}`, font.id));
      if (fonts.length === 1) select.selectedIndex = 1;
      open.disabled = !select.value;
      status.textContent = `${fonts.length} 件の書体が見つかりました。`;
    } catch (error) {
      status.textContent = String(error);
    } finally {
      submit.disabled = false;
    }
  });
  select.addEventListener("change", () => { open.disabled = !select.value; });
  open.addEventListener("click", () => inspector.open(select.value, select.selectedOptions[0]?.text ?? select.value));
  mountKtavCompose(root.querySelector<HTMLElement>("[data-font-compose]")!, {
    search: async (query, origin) => (await call("search", {query, source: origin === "local" ? "import" : origin})).fonts,
    searchEmoji: (query, origin) => call("searchEmoji", {query, source: origin === "local" ? "import" : origin}),
    searchEmojiPreview: () => call("searchEmoji", {query: "", source: "local-preview"}),
    renderEmojiPreview: (id, text) => call("render", {id, text}),
    compose: async recipe => ({font: await call("compose", {recipe})}),
    onCreated: path => { root.querySelector("[data-composed-font]")!.textContent = path; },
  });
}
