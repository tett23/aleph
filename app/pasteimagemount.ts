// Pasting an image from the clipboard into a .gm or .md sheet (docs/adr/0031):
// the image is written beside the sheet and a reference is put after the
// caret's line as one change. The rules are in pasteimage.ts. The Canvas editor
// pastes with pasteImage too (docs/adr/0232).
import { api } from "./api.ts";
import type { Ctx } from "./ctx.ts";
import { freeName } from "./library.ts";
import { pasteAtLine, pasteDecision, pastedName, toPng, type Placed } from "./pasteimage.ts";
import { reloadTree } from "./ui/tree.ts";
import { withCause } from "./messages.ts";

const fs = { exists: api.exists, readBytes: api.readBytes, readText: api.readText, writeText: api.writeText, copyFile: api.copyFile, listDir: api.listDir };

/** An image file's bytes, drawn into a PNG when @figure would not take its kind. */
const bytesOf = async (f: File): Promise<Uint8Array> => {
  if (!toPng(f.type)) return new Uint8Array(await f.arrayBuffer());
  const bmp = await createImageBitmap(f);
  const c = document.createElement("canvas");
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext("2d")!.drawImage(bmp, 0, 0);
  const blob = await new Promise<Blob | null>((r) => c.toBlob(r, "image/png"));
  return new Uint8Array(await blob!.arrayBuffer());
};

/** Writes the images to the place and returns their references. */
const writeImages = async (place: { dir: string; ref: string }, files: File[]): Promise<string[]> => {
  const now = new Date();
  const refs: string[] = [];
  for (const f of files) {
    const name = await freeName(fs, place.dir, pastedName(now, f.type));
    await api.writeBytes(`${place.dir}/${name}`, await bytesOf(f));
    refs.push(`${place.ref}/${name}`);
  }
  return refs;
};

/**
 * A paste into either editor (docs/adr/0031, 0232): an image without text stops the default paste, is written,
 * and `insert` puts its references after the caret's line (`line()`, read when the paste begins) in the text of
 * the time. Sheets that take no images get a toast. Anything else is left to the default paste.
 */
export const pasteImage = (ctx: Ctx, e: ClipboardEvent, path: string, kind: string, line: () => number,
  insert: (placed: Placed) => boolean | Promise<boolean>) => {
  const cd = e.clipboardData;
  if (!cd) return;
  const files = [...cd.files];
  const decision = pasteDecision(cd.getData("text/plain"), files.map((f) => f.type), path, kind, ctx.projects);
  if (decision.action === "default") return;
  // the default would bring no text anyway; stopping it also stops beforeinput
  e.preventDefault();
  if (decision.action === "toast") return ctx.toast(decision.message);
  const images = files.filter((f) => f.type.startsWith("image/"));
  void pasteAtLine(kind, line(), () => writeImages(decision.place, images), insert)
    .then(async (inserted) => {
      if (inserted) ctx.toast(kind === "gm" ? "images/ に保存し、@figure を差し込みました" : "画像を差し込みました");
      await reloadTree(ctx);
      ctx.refresh(["sidebar"]);
    })
    .catch((err) => ctx.notify({ message: withCause("貼り付けた画像をファイルに書けませんでした。書く権限と空き容量を確かめてから、もう一度貼り付けてください", err), level: "error", sticky: true }));
};

export const mountPasteImage = (ctx: Ctx) => {
  ctx.editorPlugins.push((doc, c) => ({
    attach: (t) => {
      const onPaste = (e: ClipboardEvent) => {
        const path = [...c.editors.entries()].find(([, ed]) => ed.edit === t)?.[0] ?? doc.path;
        pasteImage(c, e, path, doc.kind, () => t.core.doc().lineAt(t.core.sel().head).number, (placed) => {
          const { at, insert } = placed(t.core.text());
          t.apply([{ from: at, insert }], "input.paste-image");
          return true;
        });
      };
      t.view.content.addEventListener("paste", onPaste, true);
      return () => t.view.content.removeEventListener("paste", onPaste, true);
    },
  }));
};
