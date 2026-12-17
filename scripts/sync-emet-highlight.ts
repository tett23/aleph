#!/usr/bin/env node
/**
 * Syncs `app/ed/emet-highlight.json` from `tett23/emet`'s
 * `editors/textmate/emet.tmLanguage.json` (docs/adr/0292).
 *
 * Usage:
 *   node scripts/sync-emet-highlight.ts [emet-repo-dir] [rev]
 */
import { execFileSync } from "node:child_process";
import { existsSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

type TmRule = { name: string; match: string };
type TmLanguage = { repository: Record<string, TmRule> };

export type EmetHighlightSnapshot = {
  sourceRepo: "tett23/emet";
  sourceRev: string;
  rules: Record<string, {
    scope: string;
    sample: string;
    expectedClass: string;
  }>;
  keywords: string[];
};

const SCOPE_TO_CLASS: Record<string, string> = {
  "comment.emet": "t-comment",
  "string.quoted.emet": "t-string",
  "constant.language.emet": "t-constant",
  "constant.numeric.emet": "t-number",
  "keyword.control.emet": "t-keyword",
  "entity.name.type.emet": "t-type",
  "keyword.operator.emet": "t-operator",
  "punctuation.emet": "t-punct",
};

const RULE_SAMPLES: Record<string, string> = {
  AndAnd: "&&",
  Arrow: "->",
  At: "@",
  Backslash: "\\",
  CharLit: "'a'",
  Colon: ":",
  ColonColon: "::",
  ColonEq: ":=",
  Comma: ",",
  Comment: "-- comment",
  Concat: "++",
  Dot: ".",
  Eq: "=",
  EqEq: "==",
  FatArrow: "=>",
  Ge: ">=",
  Gt: ">",
  KwVia: "via",
  LBrace: "{",
  LBracket: "[",
  LParen: "(",
  Le: "<=",
  Lt: "<",
  Minus: "-",
  Neq: "/=",
  Num: "1e-3",
  OrOr: "||",
  Percent: "%",
  Pipe: "|",
  Plus: "+",
  Pow: "**",
  Question: "?",
  RBrace: "}",
  RBracket: "]",
  RParen: ")",
  Reserved: "pub",
  RowClose: ">",
  RowOpen: "<",
  Semi: ";",
  Slash: "/",
  Star: "*",
  StrLit: '"hello"',
  SymId: ":sym",
  SymQ: ':"quoted"',
  Unit: "()",
  Upper: "Int",
};

const extractKeywords = (pattern: string): string[] => {
  const out: string[] = [];
  for (const m of pattern.matchAll(/([A-Za-z_][A-Za-z0-9_]*)\(\?!\[A-Za-z0-9_'\]\)/g)) {
    out.push(m[1]);
  }
  return out;
};

const main = () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const root = resolve(here, "..");
  const defaultEmetDir = existsSync(resolve(root, "../emet"))
    ? resolve(root, "../emet")
    : resolve(root, "../../../emet");
  const emetDir = process.argv[2] ?? defaultEmetDir;
  const revArg = process.argv[3] ?? "origin/main";

  const sourceRev = execFileSync("git", ["-C", emetDir, "rev-parse", "--short=7", revArg], {
    encoding: "utf8",
  }).trim();
  const raw = execFileSync(
    "git",
    ["-C", emetDir, "show", `${revArg}:editors/textmate/emet.tmLanguage.json`],
    { encoding: "utf8" },
  );
  const tm = JSON.parse(raw) as TmLanguage;

  const rules: EmetHighlightSnapshot["rules"] = {};
  for (const name of Object.keys(tm.repository).sort()) {
    const rule = tm.repository[name];
    const expectedClass = SCOPE_TO_CLASS[rule.name] ?? "";
    const sample = RULE_SAMPLES[name] ?? "";
    rules[name] = { scope: rule.name, sample, expectedClass };
  }

  const keywords = Array.from(
    new Set([
      ...extractKeywords(tm.repository.Reserved?.match ?? ""),
      ...extractKeywords(tm.repository.KwVia?.match ?? ""),
    ]),
  );

  const snapshot: EmetHighlightSnapshot = {
    sourceRepo: "tett23/emet",
    sourceRev,
    rules,
    keywords,
  };

  const outPath = resolve(root, "app/ed/emet-highlight.json");
  writeFileSync(outPath, JSON.stringify(snapshot, null, 2) + "\n", "utf8");
  process.stdout.write(`Wrote ${outPath} (${Object.keys(rules).length} rules, ${keywords.length} keywords, rev ${sourceRev})\n`);
};

main();
