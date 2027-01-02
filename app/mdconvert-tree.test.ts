import assert from "node:assert/strict";
import test from "node:test";
import { createServer } from "vite";
import { handClock } from "./waiting-fixture.ts";

test("ADR 0065 I3: a clicked md uses its live text while another tab is active", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    const { initialState, reduce } = await server.ssrLoadModule("/app/store.ts");
    const { convertToGm } = await server.ssrLoadModule("/app/mdconvert.ts");
    const doc = (path: string, text: string) => ({ path, text, saved: text, kind: "md", project: null, workspace: "/w", grid: { chars: 40, lines: 20, vertical: false } });
    let state = reduce(initialState(), { type: "open", docs: [doc("/w/first.md", "# Original")] });
    state = reduce(state, { type: "open", docs: [doc("/w/second.md", "# Active")], newTab: true });
    const previews: unknown[][] = [];
    const saves: unknown[][] = [];
    const opened: string[][] = [];
    let overwrite = false;
    api.previewManuscriptConversion = async (source: string, project: string | null, format: string, text: string | null) => {
      previews.push([source, project, format, text]);
      return { kind: "done", value: {
        source,
        destination: source.replace(/\.(md|tex)$/i, ".gm"),
        project,
        format,
        overwrite,
        revision: "test-revision",
        sourceText: text ?? "# Disk",
        existingGm: overwrite ? "# Old\n" : null,
        gm: text ?? "# Disk",
        diagnostics: [],
        rawStderr: "",
      } };
    };
    api.newStop = async () => 1;
    api.saveManuscriptConversion = async (
      source: string,
      project: string | null,
      format: string,
      revision: string,
      ow: boolean,
      registerChapter: boolean,
      text: string | null,
    ) => {
      saves.push([source, project, format, revision, ow, registerChapter, text]);
      return { kind: "done", value: { destination: source.replace(/\.(md|tex)$/i, ".gm"), project, chapterRegistered: registerChapter } };
    };
    api.listTree = async () => [];
    api.locateImport = async () => ({ kind: "fresh" });
    const errors: string[] = [];
    const ctx = {
      store: { get: () => state },
      projects: [] as string[],
      editors: new Map([["/w/first.md", { text: () => "# Edited" }]]),
      titles: new Map(),
      refresh: () => {},
      open: async (paths: string[]) => { opened.push(paths); },
      toast: () => {},
      notify: ({ message }: { message: string }) => { errors.push(message); return { dismiss: () => {} }; },
    };

    await convertToGm(ctx, "/w/first.md", {
      clock: handClock().clock,
      pickFormat: async () => "gfm",
      confirmPreview: async () => ({ registerChapter: false, runCheck: false }),
    });
    assert.deepEqual(previews[0], ["/w/first.md", null, "gfm", "# Edited"]);
    assert.deepEqual(saves[0], ["/w/first.md", null, "gfm", "test-revision", false, false, "# Edited"]);
    assert.deepEqual(opened, [["/w/first.gm"]]);

    await convertToGm(ctx, "/w/third.md", {
      clock: handClock().clock,
      pickFormat: async () => "zenn",
      confirmPreview: async () => ({ registerChapter: false, runCheck: false }),
    });
    assert.deepEqual(saves[1], ["/w/third.md", null, "zenn", "test-revision", false, false, null]);
    assert.deepEqual(opened[1], ["/w/third.gm"]);

    // Cancelling overwrite preview does not save or open anything
    overwrite = true;
    await convertToGm(ctx, "/w/first.md", {
      clock: handClock().clock,
      pickFormat: async () => "gfm",
      confirmPreview: async () => null,
    });
    assert.equal(opened.length, 2);
    assert.equal(saves.length, 2);

    // Preview error surfaces message and does not save
    state = reduce(state, { type: "open", docs: [doc("/w/book/chapter.md", "# Project")], newTab: true });
    ctx.projects.push("/w/book");
    api.previewManuscriptConversion = async () => { throw new Error("golem import unavailable"); };
    await convertToGm(ctx, "/w/book/chapter.md", {
      clock: handClock().clock,
      pickFormat: async () => "gfm",
      confirmPreview: async () => ({ registerChapter: true, runCheck: true }),
    });
    assert.equal(opened.length, 2);
    assert.match(errors[0], /golem import unavailable/);
  } finally {
    await server.close();
  }
});

test("ADR 0061 A1, I2, I3: supports all four formats, highlights unsupported and preamble spans, and separates save from registration", async () => {
  const server = await createServer({ configFile: false, server: { middlewareMode: true, ws: false }, appType: "custom" });
  try {
    const { api } = await server.ssrLoadModule("/app/api.ts");
    const { initialState } = await server.ssrLoadModule("/app/store.ts");
    const { buildPreviewHtml, convertToGm, formatOptionsFor, isConvertiblePath } = await server.ssrLoadModule("/app/mdconvert.ts");

    assert.equal(isConvertiblePath("/w/a.md"), true);
    assert.equal(isConvertiblePath("/w/a.tex"), true);
    assert.equal(isConvertiblePath("/w/a.gm"), false);
    assert.deepEqual(formatOptionsFor("/w/a.md").map((o: { format: string }) => o.format), ["gfm", "zenn"]);
    assert.deepEqual(formatOptionsFor("/w/a.tex").map((o: { format: string }) => o.format), ["latex", "tikz"]);

    const html = buildPreviewHtml({
      source: "/w/book/paper.tex",
      destination: "/w/book/paper.gm",
      project: "/w/book",
      format: "latex",
      overwrite: true,
      revision: "rev-1",
      sourceText: "\\documentclass{article}\n\\unknowncmd{<x>}",
      existingGm: "# Old\n",
      gm: "\\documentclass{article}\n\\unknowncmd{<x>}",
      diagnostics: [
        { line: 1, column: 1, severity: "warning", code: "G10102", message: "document 環境の外側", snippet: "\\documentclass{article}", isPreamble: true, isUnsupported: true, outputLine: 1 },
        { line: 2, column: 1, severity: "warning", code: "G10100", message: "未対応の命令", snippet: "\\unknowncmd{<x>}", isPreamble: false, isUnsupported: true, outputLine: 2 },
      ],
      rawStderr: "",
    });
    assert.match(html, /プリアンブル（評価せず原文を保持）/);
    assert.match(html, /mdconv-preamble/);
    assert.match(html, /mdconv-unsupported/);
    assert.match(html, /上書き差分/);
    assert.match(html, /&lt;x&gt;/);
    assert.match(html, /data-register/);
    assert.match(html, /data-check/);
    assert.doesNotMatch(html, /<x>/);
    // Checkboxes default to unchecked
    assert.doesNotMatch(html, /checked/);

    const saved: unknown[][] = [];
    api.previewManuscriptConversion = async (source: string, project: string | null, format: string) => ({ kind: "done", value: {
      source,
      destination: source.replace(/\.(md|tex)$/i, ".gm"),
      project,
      format,
      overwrite: false,
      revision: "rev-2",
      sourceText: "src",
      existingGm: null,
      gm: "out",
      diagnostics: [],
      rawStderr: "",
    } });
    api.newStop = async () => 1;
    api.saveManuscriptConversion = async (...args: unknown[]) => {
      saved.push(args);
      return { kind: "done", value: { destination: "/w/book/fig.gm", project: "/w/book", chapterRegistered: false } };
    };
    api.listTree = async () => [];
    api.locateImport = async () => ({ kind: "fresh" });
    const ctx = {
      store: { get: () => initialState() },
      projects: ["/w/book"],
      editors: new Map(),
      titles: new Map(),
      refresh: () => {},
      open: async () => {},
      toast: () => {},
      notify: () => ({ dismiss: () => {} }),
    };

    // Cancelling format picker aborts immediately
    await convertToGm(ctx, "/w/book/fig.tex", {
      clock: handClock().clock,
      pickFormat: async () => null,
      confirmPreview: async () => ({ registerChapter: true, runCheck: true }),
    });
    assert.equal(saved.length, 0);

    // TikZ conversion saves without registering chapter or running check
    await convertToGm(ctx, "/w/book/fig.tex", {
      clock: handClock().clock,
      pickFormat: async () => "tikz",
      confirmPreview: async () => ({ registerChapter: false, runCheck: false }),
    });
    assert.equal(saved.length, 1);
    assert.equal(saved[0][2], "tikz");
    assert.equal(saved[0][5], false);
  } finally {
    await server.close();
  }
});
