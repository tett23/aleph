// The list of the output's fonts, the screen that reads a font's terms and permits its use, and the
// screen of the permissions given (docs/adr/0365).
import type { OutputFontPermissionInput } from "./api.ts";
import { esc } from "./esc.ts";
import {
  ANSWER, blocked, canPermit, keptPermissions, permissionInputs, purposeLabel, quoteOf, rowPurposes, rowTerms, scopeText,
  type Answer, type FontRow, type KeptPermission, type PurposeAnswer, type RowFace, type TermsText,
} from "./fontpermission-model.ts";

/** Opens the file in Finder, or the address in the browser. */
export type Opener = { reveal: (path: string) => void; url: (url: string) => void };
export type ListAction =
  | { kind: "terms"; row: FontRow }
  | { kind: "permissions"; row: FontRow }
  | { kind: "editions" };

const faceNames = (faces: RowFace[]) => faces.map((face) => face.label).join("、");
const button = (attribute: string, label: string, main = false) =>
  `<button type="button" class="btn${main ? " pri" : ""}" ${attribute}>${esc(label)}</button>`;

/** Shows a dialog until it closes; `wire` gives it its behaviour, with the function that ends it. */
const show = <T>(name: string, title: string, body: string, wire: (dialog: HTMLDialogElement, done: (value: T) => void) => void): Promise<T | null> =>
  new Promise((resolve) => {
    const dialog = document.createElement("dialog");
    dialog.className = `dialog font-permission ${name}`;
    dialog.setAttribute("aria-label", title);
    dialog.innerHTML = `<h3>${esc(title)}</h3>${body}`;
    let result: T | null = null;
    wire(dialog, (value) => {
      result = value;
      dialog.close();
    });
    for (const close of dialog.querySelectorAll<HTMLButtonElement>("[data-close]")) close.onclick = () => dialog.close();
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });

// ---------------------------------------------------------------- the list

const TAG: Record<FontRow["state"], { text: string; tone: string }> = {
  "terms-changed": { text: "規約が変わった", tone: "todo" },
  eligible: { text: "規約を読む", tone: "todo" },
  denied: { text: "使えない", tone: "no" },
  "ktav-too-old": { text: "使えない", tone: "no" },
  "edition-missing": { text: "版が未定", tone: "todo" },
  usable: { text: "使える", tone: "ok" },
};

const rowText = (row: FontRow): string => {
  switch (row.state) {
    case "terms-changed": return "規約が変わりました。読み直すまで出力に使えません。"; // ADR 0189: not an error text
    case "eligible": return `${row.why}。規約を読めば許可できます。`;
    case "edition-missing": return "出力に使う版が決まっていません。「版を選ぶ…」で選んでください。"; // ADR 0189: not an error text
    case "usable": {
      if (!row.permitted) return "ライセンスを確かめました。";
      const days = [...new Set(keptPermissions(row).flatMap(({ day }) => day ?? []))].sort();
      return `個別許可で使っています${days.length ? `（${days.join("、")} に確認）` : ""}。`;
    }
    default: return `${row.why}。${row.next}。`;
  }
};

const detailsHtml = (row: FontRow) =>
  `<details><summary>詳細</summary>${row.faces.map(({ label, font, uses }) => `<p>${esc(label)}　${esc(font.path)}（フェイス ${font.face}）<br>
    SHA-256 <code>${esc(font.sha256)}</code>${uses.map((use) =>
      `<br>${esc(purposeLabel(use.purpose))}　${esc([use.version, use.detail].filter(Boolean).join("　"))}`).join("")}</p>`).join("")}</details>`;

const rowButton = (row: FontRow, i: number): string => {
  if (row.state === "terms-changed") return button(`data-terms="${i}"`, "規約を読み直す…", true);
  if (row.state === "eligible") return button(`data-terms="${i}"`, "規約を読む…", true);
  if (row.state === "edition-missing") return button("data-editions", "版を選ぶ…");
  return row.permitted ? button(`data-permissions="${i}"`, "許可の内容…") : "";
};

export const listHtml = (rows: FontRow[], notice: string): string => {
  const todo = rows.filter(canPermit).length;
  return `${notice ? `<p class="fp-notice" role="alert">${esc(notice)}</p>` : ""}
    <p class="muted">${todo ? `${todo} 件の書体は、規約を読むまで出力に使えません。` : "この出力に使う書体の一覧です。"}</p>
    <ul class="fp-list">${rows.map((row, i) => `<li>
      <span class="fp-tag ${TAG[row.state].tone}">${TAG[row.state].text}</span>
      <div><strong>${esc(row.name)}</strong>　${esc(faceNames(row.faces))}<p>${esc(rowText(row))}</p>${
        row.state === "denied" || row.state === "ktav-too-old" ? detailsHtml(row) : ""}</div>
      ${rowButton(row, i)}</li>`).join("")}</ul>
    <div class="mbuttons"><span class="fp-left">${button("data-editions", "版を選ぶ…")}</span>${button("data-close", "閉じる")}</div>`;
};

export const fontList = (rows: FontRow[], project: string, notice: string): Promise<ListAction | null> =>
  show("fp-fonts", `「${project}」の出力フォント`, listHtml(rows, notice), (dialog, done) => {
    for (const kind of ["terms", "permissions"] as const) {
      for (const open of dialog.querySelectorAll<HTMLButtonElement>(`[data-${kind}]`)) {
        open.onclick = () => done({ kind, row: rows[Number(open.dataset[kind])] });
      }
    }
    for (const open of dialog.querySelectorAll<HTMLButtonElement>("[data-editions]")) open.onclick = () => done({ kind: "editions" });
  });

// ---------------------------------------------------------------- the terms

/** The rows a text takes in its field, about 30 full-width characters wide; a longer one scrolls. */
const textRows = (text: string) => Math.min(10, Math.max(2, text.split("\n")
  .reduce((rows, line) => rows + Math.max(1, Math.ceil([...line].reduce((width, c) => width + (c < "\u0300" ? 1 : 2), 0) / 60)), 0)));

const termsHtml = (items: TermsText[]): string =>
  items.length ? items.map((item, i) => {
    const only = item.faces.length ? `<span class="fp-only">${esc(item.faces.join("、"))} だけ</span>` : "";
    const body = item.text === null
      ? "<p>この画面では表示できません。</p>"
      : `<textarea class="field wide" aria-readonly="true" spellcheck="false" data-text="${i}" aria-labelledby="fp-item-${i}" rows="${textRows(item.text)}">\n${esc(item.text)}</textarea>`;
    return `<section><h4 id="fp-item-${i}">${esc(item.heading)}${only}</h4>${item.note ? `<p class="muted">${esc(item.note)}</p>` : ""}${body}
      ${item.path ? button(`data-reveal="${i}"`, "Finder で表示") : ""}${item.url ? button(`data-url="${i}"`, "配布元を開く") : ""}</section>`;
  }).join("") : "<p>フォントの中にも隣にも、規約の文がありません。配布元で規約を確かめてください。</p>";

/** Refuses every change to a field. WebKit moves no caret with the arrow keys in a `readonly` one,
 * so its text could not be selected without a mouse (docs/adr/0365 A5). */
export const keepText = (field: HTMLTextAreaElement) => {
  const kept = field.value;
  field.addEventListener("beforeinput", (event) => event.preventDefault());
  // what an input method composes cannot be refused, only taken back
  field.addEventListener("input", () => { field.value = kept; });
};

const questionHtml = (purpose: string, i: number, documents: string[]): string => `<fieldset data-purpose="${i}">
  <legend>${esc(purposeLabel(purpose))}</legend>
  ${(Object.keys(ANSWER) as Answer[]).map((answer) =>
    `<label><input type="radio" name="fp-answer-${i}" value="${answer}"> ${ANSWER[answer]}</label>`).join("")}
  <div data-evidence hidden>
    <ul class="fp-quotes" data-quotes aria-label="根拠にした文"></ul>
    ${button("data-quote", "選んだ文を根拠にする")}
    <label>補足 <textarea class="field wide" rows="2" data-note></textarea></label>
    ${documents.map((path) => `<label><input type="checkbox" data-document="${esc(path)}"> ${esc(path)} の添付を必須にする</label>`).join("")}
  </div>
  <p data-forbidden hidden>この使い方は許可できません。別の書体に替えてください。</p></fieldset>`;

const documentsFor = (row: FontRow, purpose: string) =>
  [...new Set(row.faces.flatMap(({ uses }) => uses.filter((use) => use.purpose === purpose).flatMap((use) => use.documents)))];

export const formHtml = (row: FontRow, items: TermsText[], project: string, notice: string): string => {
  const scope = scopeText(row, project);
  const before = row.state === "terms-changed" ? keptPermissions(row) : [];
  return `${notice ? `<p class="fp-notice" role="alert">${esc(notice)}</p>` : ""}
    <div class="fp-columns"><div class="fp-terms" role="group" aria-label="規約">${termsHtml(items)}${before.length ? `<section><h4>前に保存した根拠</h4>
      ${before.map(({ purpose, faces, basis }) => `<p>${esc(purposeLabel(purpose))}　${esc(faces.join("、"))}</p><pre>${esc(basis)}</pre>`).join("")}</section>` : ""}</div>
    <div class="fp-answers"><p>この規約は、この本を配布・販売するために次のことを許していますか。</p>
      ${rowPurposes(row).map((purpose, i) => questionHtml(purpose, i, documentsFor(row, purpose))).join("")}</div></div>
    <section class="fp-scope"><h4>許可の範囲</h4>
      <p>${row.faces.map(({ label }, i) => `<label><input type="checkbox" data-face="${i}" checked> ${esc(label)}</label>`).join("　")}　を、${esc(scope.use)}</p>
      <p class="muted">${esc(scope.limits)}</p></section>
    ${detailsHtml(row)}
    <div class="mbuttons"><p class="fp-status" role="status"></p>${button("data-close", "やめる")}${button("data-save disabled", "許可を保存", true)}</div>`;
};

/** `day`: YYYY-MM-DD, in the writer's time zone. */
export const termsForm = (row: FontRow, project: string, day: string, opener: Opener, notice: string): Promise<OutputFontPermissionInput[] | null> => {
  const items = rowTerms(row);
  return show("fp-form", `「${row.name}」を、この本の出力に使う`, formHtml(row, items, project, notice), (dialog, done) => {
    const answers: PurposeAnswer[] = rowPurposes(row).map((purpose) => ({ purpose, answer: null, quotes: [], note: "" }));
    const status = dialog.querySelector<HTMLElement>(".fp-status")!;
    const save = dialog.querySelector<HTMLButtonElement>("[data-save]")!;
    const faceBoxes = [...dialog.querySelectorAll<HTMLInputElement>("[data-face]")];
    const faces = () => row.faces.filter((_, i) => faceBoxes[i].checked);
    const sync = () => {
      const why = blocked(answers, faces(), day);
      save.disabled = why !== null;
      status.textContent = why ?? "";
    };
    // the text selected last: the button of a use takes the quotation from it
    let selected: HTMLTextAreaElement | null = null;
    for (const text of dialog.querySelectorAll<HTMLTextAreaElement>("[data-text]")) {
      keepText(text);
      text.addEventListener("select", () => { selected = text; });
      text.addEventListener("focus", () => { selected ??= text; });
    }
    for (const [i, answer] of answers.entries()) {
      const field = dialog.querySelector<HTMLElement>(`[data-purpose="${i}"]`)!;
      const list = field.querySelector<HTMLElement>("[data-quotes]")!;
      const quote = field.querySelector<HTMLButtonElement>("[data-quote]")!;
      const drawQuotes = () => {
        list.innerHTML = answer.quotes.map(({ text, source }, at) =>
          `<li><q>${esc(text)}</q><small>${esc(source)}</small>${button(`data-drop="${at}" aria-label="根拠 ${at + 1} を外す"`, "外す")}</li>`).join("");
        for (const drop of list.querySelectorAll<HTMLButtonElement>("[data-drop]")) {
          drop.onclick = () => {
            answer.quotes.splice(Number(drop.dataset.drop), 1);
            drawQuotes();
            quote.focus();
            sync();
          };
        }
      };
      for (const radio of field.querySelectorAll<HTMLInputElement>("[type=radio]")) {
        radio.onchange = () => {
          answer.answer = radio.value as Answer;
          field.querySelector<HTMLElement>("[data-evidence]")!.hidden = answer.answer === "forbidden";
          field.querySelector<HTMLElement>("[data-forbidden]")!.hidden = answer.answer !== "forbidden";
          sync();
        };
      }
      const note = field.querySelector<HTMLTextAreaElement>("[data-note]")!;
      note.oninput = () => { answer.note = note.value; sync(); };
      quote.onclick = () => {
        const item = selected && items[Number(selected.dataset.text)];
        const made = item ? quoteOf(item, selected!.selectionStart, selected!.selectionEnd) : "規約の欄で、根拠にする文を選んでください。";
        if (typeof made === "string") {
          status.textContent = made;
          return;
        }
        if (!answer.quotes.some((known) => known.text === made.text && known.source === made.source)) answer.quotes.push(made);
        drawQuotes();
        sync();
      };
    }
    for (const box of faceBoxes) box.onchange = sync;
    for (const reveal of dialog.querySelectorAll<HTMLButtonElement>("[data-reveal]")) reveal.onclick = () => opener.reveal(items[Number(reveal.dataset.reveal)].path!);
    for (const url of dialog.querySelectorAll<HTMLButtonElement>("[data-url]")) url.onclick = () => opener.url(items[Number(url.dataset.url)].url!);
    save.onclick = () => {
      if (blocked(answers, faces(), day) !== null) return;
      const attached = (i: number) => new Set([...dialog.querySelectorAll<HTMLInputElement>(`[data-purpose="${i}"] [data-document]:checked`)]
        .map((box) => box.dataset.document!));
      done(answers.flatMap((answer, i) => permissionInputs(faces(), [answer], attached(i), day)));
    };
    sync();
  });
};

// ---------------------------------------------------------------- the permissions given

export const permissionsHtml = (row: FontRow, kept: KeptPermission[], items: TermsText[]): string => `
  ${kept.map((permission, i) => `<section class="fp-kept"><h4>${esc(purposeLabel(permission.purpose))}　${esc(permission.faces.join("、"))}</h4>
    ${permission.earlier ? "<p>前のフォントのファイルへの許可です。今のファイルには効きません。取り消すと、今のファイルの規約を読んで許可できます。</p>" : ""}
    <pre>${esc(permission.basis)}</pre>
    ${button(`data-revoke="${i}" aria-describedby="fp-revoke"`, "許可を取り消す")}</section>`).join("")}
  <p id="fp-revoke" class="muted">取り消すと、次のビルドから、この書体を使う出力が止まります。書き出し済みのファイルは変わりません。</p>
  <details><summary>今の規約</summary><div class="fp-terms">${termsHtml(items)}</div></details>
  ${detailsHtml(row)}
  <div class="mbuttons">${button("data-close", "閉じる")}</div>`;

/** The ids of the permissions to take back, or null. */
export const permissionsDialog = (row: FontRow, opener: Opener): Promise<string[] | null> => {
  const kept = keptPermissions(row);
  const items = rowTerms(row);
  return show("fp-permissions", `「${row.name}」の許可の内容`, permissionsHtml(row, kept, items), (dialog, done) => {
    for (const revoke of dialog.querySelectorAll<HTMLButtonElement>("[data-revoke]")) revoke.onclick = () => done(kept[Number(revoke.dataset.revoke)].ids);
    for (const reveal of dialog.querySelectorAll<HTMLButtonElement>("[data-reveal]")) reveal.onclick = () => opener.reveal(items[Number(reveal.dataset.reveal)].path!);
    for (const url of dialog.querySelectorAll<HTMLButtonElement>("[data-url]")) url.onclick = () => opener.url(items[Number(url.dataset.url)].url!);
  });
};
