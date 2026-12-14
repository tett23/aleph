import type { OutputFontPermissionInput, OutputFontReview, OutputFontUse } from "./api.ts";
import { esc } from "./esc.ts";

const PURPOSE: Record<string, string> = {
  "pdf-subset": "PDF のサブセット埋め込み", "pdf-whole": "PDF の全体埋め込み",
  "html-bundle": "HTML への同梱", "epub-bundle": "EPUB への同梱",
};

export const purposeLabel = (purpose: string) => PURPOSE[purpose] ?? purpose;

export const permissionForm = (row: OutputFontReview, use: OutputFontUse): Promise<OutputFontPermissionInput | null> =>
  new Promise((resolve) => {
    const title = "個別許可を追加";
    const purpose = purposeLabel(use.purpose);
    const dialog = document.createElement("dialog");
    dialog.className = "dialog small font-permission";
    dialog.setAttribute("aria-label", title);
    dialog.innerHTML = `<h3>${title}</h3>
      <p>${esc([use.family, use.version].filter(Boolean).join(" "))}</p>
      <p>${esc(row.path)}（フェイス ${row.face}）</p><p>SHA-256 <code>${esc(row.sha256)}</code></p>
      <p>ktav の判定　${esc(use.reason ?? "許諾情報の確認が必要です")}</p>
      <label><input type="checkbox" data-purpose> ${esc(purpose)}を許可する</label>
      <p><label>許可の根拠 <textarea class="field wide" rows="3"></textarea></label></p>
      ${use.documents.map((path, i) => `<p><label><input type="checkbox" data-document="${i}"> 添付を必須にする　${esc(path)}</label></p>`).join("")}
      <p>根拠は .ktav/font-permissions.json に保存し、Git で共有できます。</p>
      <div class="mbuttons"><button type="button" data-cancel>やめる</button><button type="button" data-save disabled>許可を保存</button></div>`;
    const chosen = dialog.querySelector<HTMLInputElement>("[data-purpose]")!;
    const basis = dialog.querySelector<HTMLTextAreaElement>("textarea")!;
    const save = dialog.querySelector<HTMLButtonElement>("[data-save]")!;
    let result: OutputFontPermissionInput | null = null;
    const sync = () => { save.disabled = !chosen.checked || !basis.value.trim(); };
    chosen.onchange = basis.oninput = sync;
    save.onclick = () => {
      if (!chosen.checked || !basis.value.trim()) return;
      const documents = Array.from(dialog.querySelectorAll<HTMLInputElement>("[data-document]:checked"))
        .map((field) => use.documents[Number(field.dataset.document)]);
      result = { path: row.path, face: row.face, sha256: row.sha256, purpose: use.purpose, basis: basis.value.trim(), documents };
      dialog.close();
    };
    dialog.querySelector<HTMLButtonElement>("[data-cancel]")!.onclick = () => dialog.close();
    dialog.addEventListener("close", () => { dialog.remove(); resolve(result); }, { once: true });
    document.body.append(dialog);
    dialog.showModal();
  });
