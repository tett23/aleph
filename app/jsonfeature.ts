// JSON, JSONC, JSON5 and JSON Lines in the editor (docs/adr/0021): the grammar
// checked as diagnostics while writing, and formatting with ⌥⇧F, the toolbar
// menu and ⌘S (following the "⌘S で整形する" setting).
import type { Ctx } from "./ctx.ts";
import type { Editor, EditorPlugin } from "./editor/types.ts";
import type { SheetCheck } from "./sheet-checks.ts";
import { diffText } from "./ed/ime.ts";
import { checkJson, formatJson, formatThenSave, isJsonKind, type Flavor } from "./ed/json.ts";
import type { Doc } from "./store.ts";

const CHECK_DELAY = 300;

/** Formats a sheet as one undoable change; "error" when the document has a grammar error. */
const formatIn = (t: Editor, flavor: Flavor): "changed" | "same" | "error" => {
  const before = t.text();
  const after = formatJson(before, flavor);
  if (after === null) return "error";
  const d = diffText(before, after);
  if (!d) return "same";
  t.apply([d], "format");
  return "changed";
};

const notice = (r: "changed" | "same" | "error") => (r === "error" ? "JSON に誤りがあるため整形しません" : r === "changed" ? "整形しました" : "変更はありません");

const pluginFor = (doc: Doc, ctx: Ctx): EditorPlugin | null => {
  if (!isJsonKind(doc.kind)) return null;
  const flavor = doc.kind;
  let t: Editor | null = null;
  return {
    attach: (te) => {
      t = te;
    },
    keys: [
      {
        id: "file.save",
        key: "Mod-s",
        run: () => {
          if (!t) return false;
          const te = t;
          void formatThenSave({ formatOnSave: ctx.config.formatOnSave, format: () => formatIn(te, flavor), save: () => ctx.save([doc.path], { explicit: true }), notify: ctx.toast });
          return true;
        },
      },
      { id: "editor.format", key: "Shift-Alt-f", run: () => (t ? (ctx.toast(notice(formatIn(t, flavor))), true) : false) },
    ],
  };
};

/** The grammar checked as diagnostics while writing, in whichever editor (docs/adr/0021, docs/adr/0236). */
const checkFor = (doc: Doc): SheetCheck | null => {
  if (!isJsonKind(doc.kind)) return null;
  const flavor = doc.kind;
  return (port) => {
    let timer = 0;
    const check = () => port.setDiagnostics(checkJson(port.text(), flavor), "json");
    check();
    const off = port.listen(() => {
      clearTimeout(timer);
      timer = window.setTimeout(check, CHECK_DELAY);
    });
    return () => {
      clearTimeout(timer);
      off();
    };
  };
};

export const mountJson = (ctx: Ctx) => {
  ctx.editorPlugins.push(pluginFor);
  ctx.sheetChecks.push(checkFor);

};
