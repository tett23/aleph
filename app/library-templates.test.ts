import assert from "node:assert/strict";
import { test } from "node:test";
import { filterLibraryTemplates, templateCreationForm, templateRegistrationForm } from "./library-templates.ts";

const template = { name: '原稿 <A> "test"', path: '/shared/templates/原稿 <A> "test"' };

test("ADR 0150 A1: template search uses the name and saved path", () => {
  const other = { name: "別の原稿", path: "/other/templates/別の原稿" };
  const templates = [template, other];
  assert.deepEqual(filterLibraryTemplates(templates, "  TEST "), [template]);
  assert.deepEqual(filterLibraryTemplates(templates, "/other/"), [other]);
  assert.deepEqual(filterLibraryTemplates(templates, " "), templates);
});

test("ADR 0150 A1: registration exposes only eligible project paths and escapes their markup", () => {
  const source = '/works/one/<project> "00"';
  const form = templateRegistrationForm([{ path: source, workspace: "/works/one" }], "/shared");
  assert.match(form, /data-template-action="register"/);
  assert.match(form, /name="source"/);
  assert.match(form, /name="name"[^>]*required/);
  assert.match(form, /value="\/works\/one\/&lt;project&gt; &quot;00&quot;"/);
  assert.doesNotMatch(form, /<project>/);
  assert.doesNotMatch(templateRegistrationForm([], "/shared"), /<form\b/);
  assert.doesNotMatch(templateRegistrationForm([{ path: source, workspace: "/works/one" }], null), /<form\b/);
});

test("ADR 0150 A1: project creation requires a selected template and a registered workspace", () => {
  const form = templateCreationForm(template, ['/works/one<two>']);
  assert.match(form, /data-template-action="create"/);
  assert.match(form, /name="workspace"/);
  assert.match(form, /name="name"[^>]*required/);
  assert.match(form, /value="\/works\/one&lt;two&gt;"/);
  assert.match(form, /原稿 &lt;A&gt; &quot;test&quot;/);
  assert.doesNotMatch(templateCreationForm(null, ["/works/one"]), /<form\b/);
  assert.doesNotMatch(templateCreationForm(template, []), /<form\b/);
});
