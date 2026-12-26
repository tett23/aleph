import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const script = join(import.meta.dirname, "adr0263-record.mjs");

function setup() {
  const root = mkdtempSync(join(tmpdir(), "aleph-adr0263-record-"));
  const fixtures = join(root, "fixtures");
  const records = join(root, "observations");
  mkdirSync(fixtures);
  const manifest = join(fixtures, "manifest.json");
  const sample = Buffer.from("first EPUB bytes");
  const sha256 = createHash("sha256").update(sample).digest("hex");
  writeFileSync(join(fixtures, "first.epub"), sample);
  const book = { id: "first", path: "first.epub", sha256, items: [
    { chapter: "chapter-1.xhtml", anchor: "section", expected: "expected text" },
  ] };
  writeFileSync(manifest, JSON.stringify({ books: [book] }));
  const run = (...args: string[]) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8" });
  const common = ["--manifest", manifest, "--records", records];
  return { root, fixtures, records, manifest, book, sha256, run, common };
}

test("ADR 0263 I1: replacement hash starts new history and preserves previous observations", () => {
  const state = setup();
  try {
    const item = ["--book", "first", "--chapter", "chapter-1.xhtml", "--anchor", "section"];
    const observation = ["--reader", "Apple Books", "--version", "1", "--platform", "macOS", "--actual", "first result"];
    const first = state.run("record", ...state.common, ...item, ...observation);
    assert.equal(first.status, 0, first.stderr);

    const replacement = Buffer.from("replacement EPUB bytes");
    const newSha = createHash("sha256").update(replacement).digest("hex");
    writeFileSync(join(state.fixtures, "first.epub"), replacement);
    writeFileSync(state.manifest, JSON.stringify({ books: [{ ...state.book, sha256: newSha }] }));
    const second = state.run("record", ...state.common, ...item, ...observation);
    assert.equal(second.status, 0, second.stderr);

    const oldHistory = state.run("history", "--records", state.records, "--sha", state.sha256, "--chapter", "chapter-1.xhtml", "--anchor", "section");
    const newHistory = state.run("history", "--records", state.records, "--sha", newSha, "--chapter", "chapter-1.xhtml", "--anchor", "section");
    assert.equal(oldHistory.status, 0, oldHistory.stderr);
    assert.equal(newHistory.status, 0, newHistory.stderr);
    assert.equal(JSON.parse(oldHistory.stdout).length, 1);
    assert.equal(JSON.parse(newHistory.stdout).length, 1);
    assert.notEqual(JSON.parse(oldHistory.stdout)[0].epubSha256, JSON.parse(newHistory.stdout)[0].epubSha256);
  } finally {
    rmSync(state.root, { recursive: true, force: true });
  }
});

test("ADR 0263 I2: pending reason and later observation remain under the same item", () => {
  const state = setup();
  try {
    const item = ["--book", "first", "--chapter", "chapter-1.xhtml", "--anchor", "section"];
    const pending = state.run("record", ...state.common, ...item, "--reader", "Thorium Reader", "--pending", "Windows device unavailable");
    assert.equal(pending.status, 0, pending.stderr);
    const observed = state.run("record", ...state.common, ...item, "--reader", "Thorium Reader", "--version", "3", "--platform", "Windows", "--actual", "matches expected text");
    assert.equal(observed.status, 0, observed.stderr);
    const otherDevice = state.run("record", ...state.common, ...item, "--reader", "Apple Books", "--version", "1", "--platform", "macOS", "--actual", "matches on a second device");
    assert.equal(otherDevice.status, 0, otherDevice.stderr);
    const history = state.run("history", "--records", state.records, "--sha", state.sha256, "--chapter", "chapter-1.xhtml", "--anchor", "section");
    assert.equal(history.status, 0, history.stderr);
    const events = JSON.parse(history.stdout);
    assert.equal(events.length, 3);
    assert.ok(events.some((event: {reason?: string}) => event.reason === "Windows device unavailable"));
    assert.ok(events.some((event: {reason?: string; version?: string}) => event.reason === "Windows device unavailable" && event.version === undefined));
    assert.ok(events.some((event: {actual?: string}) => event.actual === "matches expected text"));
    assert.ok(events.some((event: {actual?: string}) => event.actual === "matches on a second device"));
    assert.ok(events.every((event: {expected: string}) => event.expected === "expected text"));
    assert.equal(readdirSync(join(state.records, state.sha256)).length, 3);
  } finally {
    rmSync(state.root, { recursive: true, force: true });
  }
});

test("ADR 0263 A1: recording requires verified EPUB bytes and a manifest item", () => {
  const state = setup();
  try {
    const args = ["record", ...state.common, "--book", "first", "--chapter", "chapter-1.xhtml", "--anchor", "section", "--reader", "Apple Books", "--version", "1", "--platform", "macOS", "--actual", "result"];
    writeFileSync(join(state.fixtures, "first.epub"), "different bytes");
    const mismatch = state.run(...args);
    assert.notEqual(mismatch.status, 0);
    assert.match(mismatch.stderr, /SHA-256/);
    assert.equal(readdirSync(state.root).includes("observations"), false);
    writeFileSync(join(state.fixtures, "first.epub"), "first EPUB bytes");
    const absent = state.run(...args.map(value => value === "section" ? "unknown" : value));
    assert.notEqual(absent.status, 0);
    assert.match(absent.stderr, /item/);
    const noReason = state.run("record", ...state.common, "--book", "first", "--chapter", "chapter-1.xhtml", "--anchor", "section", "--reader", "Apple Books", "--version", "1", "--platform", "macOS", "--pending", " ");
    assert.notEqual(noReason.status, 0);
    assert.equal(readdirSync(state.root).includes("observations"), false);
    const typo = state.run("items", "--manifest", state.manifest, "--book", "first", "--epup", join(state.fixtures, "first.epub"));
    assert.notEqual(typo.status, 0);
    assert.match(typo.stderr, /Unknown option/);
    const external = join(state.root, "opened-on-device.epub");
    writeFileSync(external, "first EPUB bytes");
    const items = state.run("items", "--manifest", state.manifest, "--book", "first", "--epub", external);
    assert.equal(items.status, 0, items.stderr);
    assert.equal(JSON.parse(items.stdout).epubSha256, state.sha256);
    const actual = state.run(...args, "--epub", external);
    assert.equal(actual.status, 0, actual.stderr);
  } finally {
    rmSync(state.root, { recursive: true, force: true });
  }
});
