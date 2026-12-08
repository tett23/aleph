// The global identity's save in the settings (docs/adr/0204): when the writer stops the
// native confirmation, Rust returns null and the form keeps what was typed.
import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import type { GitIdentity } from "./git-ipc.ts";

type Node = { value: string; textContent: string; disabled: boolean; onclick: null | (() => void); focus: () => void };

// Just enough of an element for the form: the fields, the save button and the note.
const fakeForm = () => {
  const renders: string[] = [];
  let nodes: Record<string, Node> = {};
  const node = (value = ""): Node => ({ value, textContent: "", disabled: false, onclick: null, focus: () => {} });
  const el = {
    isConnected: true,
    oninput: null as null | (() => void),
    set innerHTML(html: string) {
      renders.push(html);
      const value = (key: string) => html.match(new RegExp(`data-identity="${key}" value="([^"]*)"`))?.[1] ?? "";
      nodes = { name: node(value("name")), email: node(value("email")), save: node(), note: node() };
    },
    querySelector(selector: string) {
      if (selector.includes("data-identity=name")) return nodes.name;
      if (selector.includes("data-identity=email")) return nodes.email;
      if (selector === "[data-save]") return nodes.save;
      if (selector === "[data-git-note]") return nodes.note;
      return null;
    },
  };
  return { el, renders, nodes: () => nodes };
};

const identity = (name: string | null): GitIdentity => ({
  target: "/home/w/.gitconfig", exists: true,
  local: { name, email: name && "w@example.test" }, inherited: { name: null, email: null },
  effective: { name: null, email: null }, missing: [],
});

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test("ADR 0204 I5: when the global save returns null, the typed values stay and the note says it did not save", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { identityForm } = await server.ssrLoadModule("/app/git-settings.ts");
    const form = fakeForm();
    const asked: { target: string; name: string; email: string }[] = [];
    identityForm(form.el, identity("Before"), async (values: { target: string; name: string; email: string }) => {
      asked.push(values);
      return null;
    }, false);
    form.nodes().name.value = "After";
    form.nodes().email.value = "after@example.test";
    form.el.oninput!();
    form.nodes().save.onclick!();
    await settle();
    assert.deepEqual(asked, [{ target: "/home/w/.gitconfig", name: "After", email: "after@example.test" }]);
    assert.equal(form.renders.length, 1, "the form is not drawn again");
    assert.equal(form.nodes().name.value, "After");
    assert.equal(form.nodes().email.value, "after@example.test");
    assert.equal(form.nodes().note.textContent, "保存しませんでした");
    assert.equal(form.nodes().save.disabled, false);
  } finally {
    await server.close();
  }
});

test("ADR 0204 I6: when the global save returns the saved values, the form is drawn with them", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false }, appType: "custom" });
  try {
    const { identityForm } = await server.ssrLoadModule("/app/git-settings.ts");
    const form = fakeForm();
    identityForm(form.el, identity("Before"), async () => identity("After"), false);
    form.nodes().name.value = "After";
    form.el.oninput!();
    form.nodes().save.onclick!();
    await settle();
    assert.equal(form.renders.length, 2);
    assert.equal(form.nodes().name.value, "After");
    assert.equal(form.nodes().note.textContent, "保存しました");
  } finally {
    await server.close();
  }
});
