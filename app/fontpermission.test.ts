import assert from "node:assert/strict";
import { test } from "node:test";
import type { OutputFontReview, OutputFontUse } from "./api.ts";
import { permissionForm } from "./fontpermission.ts";

const row: OutputFontReview = {
  path: "fonts/Example.ttf", sha256: "a".repeat(64), face: 1,
  documents: [], candidates: [], selected: null, uses: [],
};
const use: OutputFontUse = {
  purpose: "pdf-subset", family: "Example", version: "1.0", reason: "license_unconfirmed",
  eligible: true, permissions: [], documents: ["licenses/Example.txt"],
};

test("ADR 0179 I4: a use and a nonblank basis require explicit confirmation", async () => {
  const field = { value: "", oninput: () => {} };
  const purpose = { checked: false, onchange: () => {} };
  const save = { disabled: true, onclick: () => {} };
  const cancel = { onclick: () => {} };
  const fields: Record<string, unknown> = { textarea: field, "[data-purpose]": purpose, "[data-save]": save, "[data-cancel]": cancel };
  let onClose = () => {};
  const dialog = {
    className: "", innerHTML: "",
    setAttribute() {}, showModal() {}, remove() {},
    addEventListener(_name: string, close: () => void) { onClose = close; },
    close() { onClose(); },
    querySelector(selector: string) { return fields[selector]; },
    querySelectorAll() { return [{ dataset: { document: "0" } }]; },
  };
  const original = Object.getOwnPropertyDescriptor(globalThis, "document");
  Object.defineProperty(globalThis, "document", {
    configurable: true, value: { createElement: () => dialog, body: { append() {} } },
  });
  try {
    const result = permissionForm(row, use);
    assert.equal(save.disabled, true);
    field.value = "  Publisher's permission  ";
    field.oninput();
    assert.equal(save.disabled, true);
    purpose.checked = true;
    purpose.onchange();
    assert.equal(save.disabled, false);
    field.value = " ";
    field.oninput();
    assert.equal(save.disabled, true);
    field.value = "  Publisher's permission  ";
    field.oninput();
    save.onclick();
    assert.deepEqual(await result, {
      path: row.path, face: row.face, sha256: row.sha256,
      purpose: "pdf-subset", basis: "Publisher's permission", documents: ["licenses/Example.txt"],
    });
    const cancelled = permissionForm(row, use);
    cancel.onclick();
    assert.equal(await cancelled, null);
  } finally {
    if (original) Object.defineProperty(globalThis, "document", original);
    else Reflect.deleteProperty(globalThis, "document");
  }
});
