import type { KtavFont } from "./library-ktav-compose.ts";
import { mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectTriggerElement } from "./ui/select-menu.ts";

export const emojiPreviewMarkup = `<details class="ktav-compose-row" data-emoji-preview>
  <summary>この Mac でプレビュー</summary>
  <div class="ktav-compose-font">
    <label>書体 ${selectMenuHtml({ attrs: "data-emoji-preview-font", disabled: true })}</label>
    <label>見本の文字列 <input type="text" data-emoji-preview-text value="👩🏽‍💻"></label>
    <button type="button" data-emoji-preview-render disabled>描画</button>
  </div>
  <p data-emoji-preview-status role="status"></p>
  <div data-emoji-preview-image></div>
</details>`;

export function mountKtavEmojiPreview(root: HTMLDetailsElement, options: {
  search: () => Promise<KtavFont[]>;
  render: (font: string, text: string) => Promise<ArrayBuffer>;
  describeError: (error: unknown) => string;
}): () => void {
  mountSelectMenus(root);
  const font = root.querySelector<SelectTriggerElement>("[data-emoji-preview-font]")!;
  const input = root.querySelector<HTMLInputElement>("[data-emoji-preview-text]")!;
  const button = root.querySelector<HTMLButtonElement>("[data-emoji-preview-render]")!;
  const status = root.querySelector<HTMLElement>("[data-emoji-preview-status]")!;
  const output = root.querySelector<HTMLElement>("[data-emoji-preview-image]")!;
  let mounted = true;
  let searched = false;
  let revision = 0;
  let url: string | undefined;

  function clear(): number {
    if (url) URL.revokeObjectURL(url);
    url = undefined;
    output.replaceChildren();
    return ++revision;
  }

  function setStatus(message: string, state = "") {
    status.textContent = message;
    status.dataset.state = state;
  }

  function edit() {
    clear();
    if (!font.disabled) setStatus("");
    button.disabled = !font.value || !input.value;
  }

  async function render() {
    if (button.disabled) return;
    const version = clear();
    const text = input.value;
    button.disabled = true;
    setStatus("絵文字を描画しています…", "busy");
    try {
      const bytes = await options.render(font.value, text);
      if (!mounted || version !== revision) return;
      url = URL.createObjectURL(new Blob([bytes], { type: "image/png" }));
      const image = document.createElement("img");
      image.src = url;
      image.alt = text;
      output.replaceChildren(image);
      setStatus("");
    } catch (error) {
      if (mounted && version === revision) setStatus(options.describeError(error), "error");
    } finally {
      if (mounted && version === revision) button.disabled = false;
    }
  }

  function submitPreview(event: KeyboardEvent) {
    if (event.key === "Enter" && !event.isComposing) {
      event.preventDefault();
      void render();
    }
  }

  function toggle() {
    if (!root.open) {
      edit();
      return;
    }
    if (searched) return;
    searched = true;
    setStatus("見本を描ける書体を調べています…", "busy");
    void options.search().then(fonts => {
      if (!mounted) return;
      if (!fonts.length) {
        setStatus("この Mac で絵文字の見本を描ける書体がありません。");
        return;
      }
      setSelectOptions(font, [
        { value: "", label: "書体を選択" },
        ...fonts.map((face) => ({ value: face.id, label: `${face.family} ${face.style}` })),
      ], "");
      font.disabled = false;
      setStatus("");
    }).catch(error => {
      if (mounted) {
        searched = false;
        setStatus(options.describeError(error), "error");
      }
    });
  }

  root.addEventListener("toggle", toggle);
  font.addEventListener("change", edit);
  input.addEventListener("input", edit);
  input.addEventListener("keydown", submitPreview);
  button.addEventListener("click", render);

  return () => {
    mounted = false;
    clear();
    root.removeEventListener("toggle", toggle);
    font.removeEventListener("change", edit);
    input.removeEventListener("input", edit);
    input.removeEventListener("keydown", submitPreview);
    button.removeEventListener("click", render);
  };
}
