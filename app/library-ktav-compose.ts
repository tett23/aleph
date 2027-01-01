// The library's ktav composition form (ADR 0155).

import { emojiPreviewMarkup, mountKtavEmojiPreview } from "./library-ktav-emoji-preview.ts";
import { withCause } from "./messages.ts";
import { getSelectLabel, mountSelectMenus, selectMenuHtml, setSelectOptions, type SelectTriggerElement } from "./ui/select-menu.ts";

export type KtavFont = {
  id: string;
  family: string;
  style: string;
  version?: string | null;
  origin?: "catalog" | "local" | "import" | "system";
  source?: string | null;
  available?: boolean;
};

export type CompositeKind = "materialized" | "virtual";
export type ComposeSource = "catalog" | "local" | "system";
export type ComposeOutcome = { kind: CompositeKind; path: string };

type Adjustment = {
  font: string;
  size: number;
  baseline: number;
  "vertical-scale": number;
  "horizontal-scale": number;
  "scale-from-center": boolean;
  axes?: Record<string, number>;
};

export type Recipe = {
  family: string;
  kanji: Adjustment;
  kana: Adjustment;
  "fullwidth-punctuation": Adjustment;
  "fullwidth-symbols": Adjustment;
  "halfwidth-latin": Adjustment;
  "halfwidth-digits": Adjustment;
  emoji?: Adjustment;
  special: (Adjustment & { characters: string })[];
};

export type AdjustmentSelection = {
  font: string;
  size: number;
  baseline: number;
  verticalScale: number;
  horizontalScale: number;
  scaleFromCenter: boolean;
  characters?: string;
  axes?: Record<string, number>;
};

type Role = keyof Pick<Recipe, "kanji" | "kana" | "fullwidth-punctuation" | "fullwidth-symbols" | "halfwidth-latin" | "halfwidth-digits">;
type RoleSelections = Record<Role, AdjustmentSelection>;

const roles: readonly [Role, string][] = [
  ["kanji", "漢字"], ["kana", "かな"], ["fullwidth-punctuation", "全角約物"],
  ["fullwidth-symbols", "全角記号"], ["halfwidth-latin", "半角欧文"], ["halfwidth-digits", "半角数字"],
];

export { roles as ktavCompositionRoles };

export function composeSourceOptions(virtualMode: boolean): { value: ComposeSource; label: string }[] {
  return virtualMode
    ? [
        { value: "catalog", label: "公式カタログ" },
        { value: "local", label: "手元のフォント" },
        { value: "system", label: "システムフォント" },
      ]
    : [
        { value: "catalog", label: "公式カタログ" },
        { value: "local", label: "手元のフォント" },
      ];
}

export function parseAxesInput(raw: string): Record<string, number> | undefined {
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  const axes: Record<string, number> = {};
  for (const part of trimmed.split(",")) {
    const entry = part.trim();
    if (!entry) continue;
    const eq = entry.indexOf("=");
    if (eq <= 0 || eq === entry.length - 1) {
      throw new Error(`error[A07173]: 可変軸の指定「${entry}」は「軸タグ=数値」（例：wght=600）の形式で入力してください。`);
    }
    const tag = entry.slice(0, eq).trim();
    const value = Number(entry.slice(eq + 1).trim());
    if (!tag || /[\u0000-\u001f\u007f-\u009f]/.test(tag) || !Number.isFinite(value)) {
      throw new Error(`error[A07174]: 可変軸の指定「${entry}」の軸タグまたは数値が正しくありません。`);
    }
    axes[tag] = value;
  }
  return Object.keys(axes).length > 0 ? axes : undefined;
}

const adjustment = (selected: AdjustmentSelection, name: string, centerAllowed: boolean): Adjustment => {
  if (!selected.font) throw new Error(`error[A07154]: ${name}のフォントが選ばれていません。${name}のフォントを選んでください。`);
  if (![selected.size, selected.baseline, selected.verticalScale, selected.horizontalScale].every(Number.isFinite)
      || selected.size <= 0 || selected.verticalScale <= 0 || selected.horizontalScale <= 0) {
    throw new Error(`error[A07155]: ${name}のサイズか比率が正の数値ではありません。${name}のサイズと比率には正の数値を入力してください。`);
  }
  if (selected.scaleFromCenter && (!centerAllowed || selected.baseline !== 0)) {
    throw new Error(`error[A07156]: ${name}は「中央を基準に伸縮」を使えません。中央を基準に伸縮できるのは、かなと特例文字でベースラインが 0 のときだけです。ベースラインを 0 にするか、「中央を基準に伸縮」を外してください。`);
  }
  let axes: Record<string, number> | undefined;
  if (selected.axes) {
    const entries = Object.entries(selected.axes);
    if (entries.length > 0) {
      axes = {};
      for (const [tag, value] of entries) {
        const cleanTag = tag.trim();
        if (!cleanTag || /[\u0000-\u001f\u007f-\u009f]/.test(cleanTag) || !Number.isFinite(value)) {
          throw new Error(`error[A07175]: ${name}の可変軸「${tag}」の指定が正しくありません。`);
        }
        axes[cleanTag] = value;
      }
    }
  }
  return {
    font: selected.font, size: selected.size, baseline: selected.baseline,
    "vertical-scale": selected.verticalScale, "horizontal-scale": selected.horizontalScale,
    "scale-from-center": selected.scaleFromCenter,
    ...(axes ? { axes } : {}),
  };
};

export function buildRecipe(
  family: string, selected: RoleSelections, special: AdjustmentSelection[], emoji?: AdjustmentSelection,
): Recipe {
  const name = family.trim();
  if (!name || /[\u0000-\u001f\u007f-\u009f]/.test(name)) throw new Error("error[A07157]: ファミリー名が空か、制御文字を含んでいます。制御文字を含まないファミリー名を入力してください。");
  const entries = Object.fromEntries(roles.map(([role, label]) =>
    [role, adjustment(selected[role], label, role === "kana")])) as Pick<Recipe, Role>;
  return {
    family: name, ...entries,
    ...(emoji?.font ? { emoji: adjustment(emoji, "絵文字", false) } : {}),
    special: special.map((entry, index) => {
      if (!entry.characters) throw new Error(`error[A07158]: 特例文字 ${index + 1} の文字が空です。特例文字 ${index + 1} の文字を入力してください。`);
      return { characters: entry.characters, ...adjustment(entry, `特例文字 ${index + 1}`, true) };
    }),
  };
}

const rowMarkup = (label: string, role?: Role | "emoji", virtualMode = false) => `<fieldset class="ktav-compose-row" ${role ? `data-role="${role}"` : "data-special"}>
  <legend>${label}</legend>
  ${role ? "" : '<div class="ktav-compose-special-controls"><label>対象文字 <input data-characters type="text" required placeholder="例：『』"></label><button type="button" data-remove-special>削除</button></div>'}
  <div class="ktav-compose-font">
    <label>検索元 ${selectMenuHtml({
      attrs: "data-source",
      value: "catalog",
      options: composeSourceOptions(virtualMode),
    })}</label>
    <label>書体を探す <input data-query type="search" placeholder="${role === "emoji" ? "例：Noto Emoji" : "ファミリー名など"}"></label>
    <label>書体 ${selectMenuHtml({
      attrs: "data-font",
      required: role !== "emoji",
      options: [{ value: "", label: role === "emoji" ? "使わない" : "検索して選択" }],
    })}</label>
  </div>
  <div class="ktav-compose-adjustments">
    <label>サイズ % <input data-size type="number" min="0.1" step="any" value="100" ${role === "emoji" ? "disabled" : "required"}></label>
    <label>ベースライン % <input data-baseline type="number" step="any" value="0" ${role === "emoji" ? "disabled" : "required"}></label>
    <label>垂直比率 % <input data-vertical-scale type="number" min="0.1" step="any" value="100" ${role === "emoji" ? "disabled" : "required"}></label>
    <label>水平比率 % <input data-horizontal-scale type="number" min="0.1" step="any" value="100" ${role === "emoji" ? "disabled" : "required"}></label>
    <label>可変軸 <input data-axes type="text" placeholder="例：wght=600" ${role === "emoji" ? "disabled" : ""}></label>
    ${role === "kana" || !role ? '<label class="ktav-compose-center"><input data-center type="checkbox">中央を基準に伸縮</label>' : ""}
  </div>
  <p data-search-status role="status"></p>
</fieldset>`;

const field = <T extends HTMLElement>(row: HTMLElement, selector: string) => row.querySelector<T>(selector)!;

const readRow = (row: HTMLElement): AdjustmentSelection => {
  const axes = parseAxesInput(field<HTMLInputElement>(row, "[data-axes]").value);
  return {
    font: field<SelectTriggerElement>(row, "[data-font]").value,
    size: Number(field<HTMLInputElement>(row, "[data-size]").value),
    baseline: Number(field<HTMLInputElement>(row, "[data-baseline]").value),
    verticalScale: Number(field<HTMLInputElement>(row, "[data-vertical-scale]").value),
    horizontalScale: Number(field<HTMLInputElement>(row, "[data-horizontal-scale]").value),
    scaleFromCenter: row.querySelector<HTMLInputElement>("[data-center]")?.checked ?? false,
    ...(axes ? { axes } : {}),
    ...(row.hasAttribute("data-special") ? { characters: field<HTMLInputElement>(row, "[data-characters]").value } : {}),
  };
};

const errorText = (error: unknown) => error instanceof Error ? error.message
  : error && typeof error === "object" && "message" in error ? String(error.message) : String(error);

export function mountKtavCompose(root: HTMLElement, options: {
  search: (query: string, source: ComposeSource) => Promise<KtavFont[]>;
  searchEmoji: (query: string, source: ComposeSource) => Promise<KtavFont[]>;
  searchEmojiPreview: () => Promise<KtavFont[]>;
  renderEmojiPreview: (id: string, text: string) => Promise<ArrayBuffer>;
  compose: (recipe: Recipe, kind: CompositeKind) => Promise<ComposeOutcome>;
  onCreated: (path: string) => void;
}): () => void {
  let mounted = true;
  let busy = false;
  const requests = new WeakMap<HTMLElement, number>();
  const timers = new Map<HTMLElement, ReturnType<typeof setTimeout>>();
  root.classList.add("ktav-compose");
  root.innerHTML = `<form data-ktav-compose>
    <header class="ktav-compose-intro">
      <h3>合成フォントを作成</h3>
      <label class="ktav-compose-family">ファミリー名 <input data-family type="text" required maxlength="255" placeholder="例：灯台 合成"></label>
      <label class="ktav-compose-virtual"><input data-virtual type="checkbox">仮想合成として作成</label>
    </header>
    <section class="ktav-compose-section" aria-labelledby="ktav-compose-roles">
      <h4 id="ktav-compose-roles">文字種ごとの書体と調整</h4>
      <div class="ktav-compose-rows" data-role-rows>${roles.map(([role, label]) => rowMarkup(label, role)).join("")}</div>
    </section>
    <section class="ktav-compose-section" aria-labelledby="ktav-compose-emoji">
      <h4 id="ktav-compose-emoji">絵文字</h4>
      <div class="ktav-compose-rows ktav-compose-emoji-rows">${rowMarkup("合成用の単色書体", "emoji")}${emojiPreviewMarkup}</div>
    </section>
    <section class="ktav-compose-section" aria-labelledby="ktav-compose-special">
      <div class="ktav-compose-section-head">
        <h4 id="ktav-compose-special">特例文字</h4>
        <button type="button" data-add-special>特例文字を追加</button>
      </div>
      <div class="ktav-compose-rows" data-special-rows></div>
    </section>
    <footer class="ktav-compose-footer">
      <button class="ktav-primary" type="submit" data-submit>共有ライブラリに作成</button>
      <p data-compose-status role="status" aria-live="polite"></p>
    </footer>
  </form>`;
  mountSelectMenus(root);
  const form = root.querySelector<HTMLFormElement>("[data-ktav-compose]")!;
  const status = field<HTMLElement>(form, "[data-compose-status]");
  const submit = field<HTMLButtonElement>(form, "[data-submit]");
  const virtualInput = field<HTMLInputElement>(form, "[data-virtual]");
  const emojiRow = field<HTMLElement>(form, '[data-role="emoji"]');
  const stopEmojiPreview = mountKtavEmojiPreview(field<HTMLDetailsElement>(form, "[data-emoji-preview]"), {
    search: options.searchEmojiPreview,
    render: options.renderEmojiPreview,
    describeError: errorText,
  });

  function updateEmojiAdjustments() {
    const selected = !!field<SelectTriggerElement>(emojiRow, "[data-font]").value;
    for (const input of emojiRow.querySelectorAll<HTMLInputElement>(".ktav-compose-adjustments input")) {
      input.disabled = !selected;
      input.required = selected && !input.hasAttribute("data-axes");
    }
  }

  function updateSourceOptions() {
    const virtualMode = virtualInput.checked;
    const nextOptions = composeSourceOptions(virtualMode);
    for (const row of form.querySelectorAll<HTMLElement>(".ktav-compose-row:not([data-emoji-preview])")) {
      const sourceSelect = field<SelectTriggerElement>(row, "[data-source]");
      const wasSystem = sourceSelect.value === "system";
      const nextValue = !virtualMode && wasSystem ? "catalog" : sourceSelect.value;
      setSelectOptions(sourceSelect, nextOptions, nextValue);
      if (!virtualMode && wasSystem) {
        const fontSelect = field<SelectTriggerElement>(row, "[data-font]");
        setSelectOptions(fontSelect, [{ value: "", label: row === emojiRow ? "使わない" : "検索して選択" }], "");
        delete row.dataset.loadedKey;
        if (row === emojiRow) updateEmojiAdjustments();
      }
    }
  }

  function lookup(row: HTMLElement) {
    const source = field<SelectTriggerElement>(row, "[data-source]").value as ComposeSource;
    const query = field<HTMLInputElement>(row, "[data-query]").value.trim();
    const key = `${source}\0${query}`;
    const emoji = row === emojiRow;
    if (row.dataset.loadedKey === key) return;
    const token = (requests.get(row) ?? 0) + 1;
    requests.set(row, token);
    const message = field<HTMLElement>(row, "[data-search-status]");
    if (emoji && !query) {
      message.dataset.state = "";
      message.textContent = "合成に使う書体名を入力してください。";
      delete row.dataset.loadedKey;
      return;
    }
    row.dataset.loadedKey = key;
    message.dataset.state = "busy";
    message.textContent = "書体を探しています…";
    const search = emoji ? options.searchEmoji : options.search;
    void search(query, source).then(fonts => {
      if (!mounted || !root.contains(row) || requests.get(row) !== token) return;
      const select = field<SelectTriggerElement>(row, "[data-font]");
      const old = select.value;
      const oldLabel = getSelectLabel(select) || old;
      const nextOptions = [
        { value: "", label: emoji ? "使わない" : "検索して選択" },
        ...fonts.map((font) => {
          const version = font.version ? ` · ${font.version}` : "";
          return { value: font.id, label: `${font.family} ${font.style}${version}` };
        }),
        ...(old && !fonts.some(font => font.id === old) ? [{ value: old, label: oldLabel }] : []),
      ];
      setSelectOptions(select, nextOptions, old);
      if (emoji) updateEmojiAdjustments();
      message.dataset.state = "ready";
      message.textContent = `${fonts.length} 件の候補`;
    }).catch(error => {
      if (mounted && root.contains(row) && requests.get(row) === token) {
        delete row.dataset.loadedKey;
        message.dataset.state = "error";
        message.textContent = withCause("error[A07159]: 書体を検索できませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください", errorText(error));
      }
    });
  }

  function scheduleLookup(row: HTMLElement) {
    const old = timers.get(row);
    if (old) clearTimeout(old);
    timers.set(row, setTimeout(() => { timers.delete(row); lookup(row); }, 180));
  }

  const onFocus = (event: FocusEvent) => {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-query],[data-font]")) return;
    const row = target.closest<HTMLElement>(".ktav-compose-row");
    if (row) lookup(row);
  };
  const onInput = (event: Event) => {
    const target = event.target as HTMLElement;
    if (!target.matches("[data-query]")) return;
    const row = target.closest<HTMLElement>(".ktav-compose-row");
    if (row) scheduleLookup(row);
  };
  const onChange = (event: Event) => {
    const target = event.target as HTMLElement;
    if (target.matches("[data-virtual]")) {
      updateSourceOptions();
      return;
    }
    const row = target.closest<HTMLElement>(".ktav-compose-row");
    if (!row) return;
    if (target.matches("[data-source]")) {
      const select = field<SelectTriggerElement>(row, "[data-font]");
      select.value = "";
      if (row === emojiRow) {
        setSelectOptions(select, [{ value: "", label: "使わない" }], "");
        updateEmojiAdjustments();
      }
      lookup(row);
    } else if (row === emojiRow && target.matches("[data-font]")) {
      updateEmojiAdjustments();
    } else if (target.matches("[data-center]")) {
      const baseline = field<HTMLInputElement>(row, "[data-baseline]");
      if ((target as HTMLInputElement).checked) baseline.value = "0";
      baseline.disabled = (target as HTMLInputElement).checked;
    }
  };
  const onClick = (event: MouseEvent) => {
    const target = event.target as HTMLElement;
    if (target.closest("[data-add-special]")) {
      const specialRows = field<HTMLElement>(form, "[data-special-rows]");
      specialRows.insertAdjacentHTML("beforeend", rowMarkup("特例文字", undefined, virtualInput.checked));
      mountSelectMenus(specialRows);
    } else {
      const remove = target.closest("[data-remove-special]");
      if (!remove) return;
      const row = remove.closest<HTMLElement>(".ktav-compose-row");
      if (!row) return;
      const timer = timers.get(row);
      if (timer) clearTimeout(timer);
      timers.delete(row);
      row.remove();
    }
  };
  const onSubmit = (event: SubmitEvent) => {
    event.preventDefault();
    if (busy) return;
    try {
      const selected = Object.fromEntries(roles.map(([role]) =>
        [role, readRow(field<HTMLElement>(form, `[data-role="${role}"]`))])) as RoleSelections;
      const special = [...form.querySelectorAll<HTMLElement>("[data-special]")].map(readRow);
      const recipe = buildRecipe(
        field<HTMLInputElement>(form, "[data-family]").value, selected, special, readRow(emojiRow),
      );
      const kind: CompositeKind = virtualInput.checked ? "virtual" : "materialized";
      busy = true;
      submit.disabled = true;
      status.dataset.state = "busy";
      status.textContent = "合成フォントを作成しています…";
      void Promise.resolve().then(() => options.compose(recipe, kind)).then(result => {
        if (!mounted) return;
        status.dataset.state = "ready";
        status.textContent = "合成フォントを共有ライブラリに保存しました。";
        options.onCreated(result.path);
      }).catch(error => {
        if (mounted) {
          status.dataset.state = "error";
          status.textContent = withCause("error[A07160]: 合成フォントを作成できませんでした。括弧の中の理由を確かめて、その文の次の一手に従ってください", errorText(error));
        }
      }).finally(() => { if (mounted) { busy = false; submit.disabled = false; } });
    } catch (error) {
      status.dataset.state = "error";
      status.textContent = `入力を確認してください：${errorText(error)}`;
    }
  };

  root.addEventListener("focusin", onFocus);
  root.addEventListener("input", onInput);
  root.addEventListener("change", onChange);
  root.addEventListener("click", onClick);
  form.addEventListener("submit", onSubmit);
  return () => {
    mounted = false;
    stopEmojiPreview();
    for (const timer of timers.values()) clearTimeout(timer);
    timers.clear();
    root.removeEventListener("focusin", onFocus);
    root.removeEventListener("input", onInput);
    root.removeEventListener("change", onChange);
    root.removeEventListener("click", onClick);
    form.removeEventListener("submit", onSubmit);
    root.classList.remove("ktav-compose");
    root.replaceChildren();
  };
}
