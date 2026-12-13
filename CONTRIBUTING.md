# Contributing to aleph

[日本語](CONTRIBUTING.ja.md)

This English version is canonical.
CONTRIBUTING.ja.md is a machine translation of it.

## Development environment

Install [adr-guard](https://github.com/tett23/adr-guard) v0.14.0 or later, and enable the git hooks after cloning.
The setting is not stored in the repository, so run it in every clone.

```sh
cargo install --git https://github.com/tett23/adr-guard --tag v0.14.0
git config core.hooksPath .githooks
```

The toolchains of the application (Rust, Node.js and Tauri) are decided in ADRs.

## How a change is made

1. Write an ADR with the status line `Status: proposed`, and have it reviewed. Do not commit the ADR before the review.
2. When the review accepts it, commit the ADR as `Status: proposed`. In the next commit, set its status to `accepted-pending` if it needs an implementation, or to `accepted` if it does not.
3. Write the tests of the ADR's test design, and see them fail.
4. Implement the change, and make the tests pass. The implementation changes the ADR's status from `accepted-pending` to `accepted`, unless the ADR has acceptance conditions checked by hand whose results are not yet recorded (see [ADRs](#adrs)).
5. Update docs/specifications.md in the same pull request. The README does not repeat what the specification covers; update it only when its own content changes: the short description, the stage of development, how to run Aleph, or the development procedures ([ADR 0272](docs/adr/0272-keep-the-specification-out-of-the-readme.md)).
6. Push a branch and open a pull request.
7. When CI passes, merge it into `main` with a merge commit (`--no-ff`).

Fixes of typos and of documents that do not change the specification need no ADR.

## ADRs

- ADRs are in `docs/adr/`, named like `0001-scope-and-formats.md`: a sequential number and a readable kebab-case name.
- An ADR has exactly one status line, which begins with `Status:`. Its value is one of `proposed`, `accepted-pending`, `accepted`, `superseded [...]`, `superseded-pending [...]`, `rejected` and `discarded`. An ADR whose decision a later ADR changes becomes `superseded` (`superseded-pending` if it awaits its implementation), with the changed part and the path of the later ADR written as JSON, like `Status: superseded [{"part":"...","by":["docs/adr/...md"]}]`. The pre-commit hook and CI check the transitions of the status.
- An ADR with acceptance conditions that a person checks by hand stays `accepted-pending` until the results of all of those checks are recorded, even when its implementation is done. The change that records the results, in a pull request or in `docs/audits/`, sets the status to `accepted` ([ADR 0212](docs/adr/0212-complete-manual-acceptance-procedures-and-section-shapes.md)).
- A committed ADR does not change, except for its status line and its links. adr-guard enforces this in the pre-commit hook and in CI. To change a decision, write a new ADR that supersedes the old one.
- Two ADRs in the same directory never share a number. CI checks this with `adr-guard check-numbers`; `adr-guard renumber` repairs a duplicate.
- To discard an ADR, set its status to `discarded` and write the reason in docs/specifications.md.
- An ADR refers to source code by a GitHub URL that contains a commit hash. `main` is never rebased, so such a URL does not change.
- An ADR lists the references used for its decision at its end.
- After writing an ADR or a document, run `adr-guard links --fix` to add links to ADR references.
- A reference to an ADR of another repository puts the repository name and the number together in the text of a link to GitHub, like `[tett23/adr-guard ADR 0019: ...](https://github.com/tett23/adr-guard/blob/main/docs/adr/...)`. adr-guard reads the word just before `ADR NNNN` as a qualifier, and reports a qualified reference that has no target.

### Invariants, acceptance conditions and test names

ADRs number their invariants and acceptance conditions, and tests name the numbers they check, by the rule that all the maintainer's repositories share ([tett23/dotfiles ADR 0124](https://github.com/tett23/dotfiles/blob/main/docs/adr/0124-invariant-and-test-naming.md), [ADR 0209](docs/adr/0209-name-invariants-and-tests-by-the-shared-rule.md)).
Aleph is not a monorepo, so its ADRs and test names put no module name before `ADR`.

The numbers follow these rules.

- An ADR numbers its invariants `I1`, `I2`, … and its acceptance conditions `A1`, `A2`, …. Other letters (`F5`, `S1`) are not used for them.
- A number does not change after the ADR is first committed.
- A reference to a number of another ADR is written `ADR NNNN I1`. A reference to an ADR of another repository puts the repository first, as in `dotfiles ADR 0124`.

The invariant section of an ADR has this form.

- Each invariant is written as `- I1: ` followed by one sentence that a test can state as a predicate.
- The section ends with one table of boundary inputs, with the columns input, expected and invariant. The invariant column names the numbers that the input checks (`I1`, `I1, I2`). Boundary inputs are such inputs as empty, one, just fitting and one over.

A test names the numbers it checks at the head of its own name, even when an outer group of tests already names the ADR.

- A name that is a string begins with `ADR NNNN I1: ` (`ADR NNNN A1: ` for an acceptance condition), followed by what the test checks: `test("ADR 0124 I1: an empty input returns empty", …)`. The check pages in `app/fixtures/` name their checks in the same form.
- A name that is an identifier, such as a Rust `#[test]` function, is `adrNNNN_i1_…` (`adrNNNN_a1_…`): `adr0124_i1_empty_input_returns_empty`.
- Several numbers of one ADR are joined with `, ` in a string and with `_` in an identifier: `ADR 0124 I1, I2: …`, `adr0124_i1_i2_…`. Numbers of two ADRs are written `ADR 0122 I1, ADR 0124 I2: …` and `adr0122_i1_adr0124_i2_…`.
- When a later ADR changes an invariant of an earlier one, the tests of the changed invariant are named by the later ADR and its number.
- An acceptance condition that a command can check has a test named in the form above. One that needs a person names its number in the steps of the ADR's test design.
- A test that checks a property that is neither an invariant nor an acceptance condition does not put an ADR number in its name. A comment just before the test names the ADR instead (`// ADR 0081`).

`scripts/check-test-names.sh` checks the names in CI.
It reads the string literals that contain `ADR NNNN` or `(docs/adr/NNNN)` in the test files (`*.test.ts`, `*.test.mjs`) and the check pages (`app/fixtures/`), and the names of the Rust `#[test]` functions that contain `adr` and four digits.
It fails on a name that does not begin in the forms above.
Names that begin with `Golem ADR NNNN`, which refer to Golem's ADRs, and template literals with `${…}` in the place of the numbers are not checked.
Strings that are not names, such as inputs that a test gives to the code it tests, are listed as `FILE:STRING` in `scripts/check-test-names.allow`.

## Languages

- Commit messages, release notes and the CHANGELOG are written in English.
- ADRs and docs/specifications.md are written in Japanese.
- README.md and CONTRIBUTING.md are written in English, and the English version is canonical. README.ja.md and CONTRIBUTING.ja.md are machine translations of them. A commit that changes an English version updates its translation in the same commit.
- The commit-msg hook and CI check this. When a change does not affect the translation, such as a fix of a link, add the trailer `Translation-Unchanged: <reason>` to the last paragraph of the commit message.

## Code

- Prefer a functional style in Rust.
- Do not use classes in TypeScript.
- Do not add a dependency for what can be written here without license problems. Write it here, with tests as thorough as those of the original.
- Scripts that are committed run with the BSD tools of macOS as well as the GNU tools of Linux.
- Do not rerun a flaky test until it passes. Find the cause and fix it.

## Git

- Do not rebase `main`. A branch may be rebased until it is merged.
- Merge with `--no-ff`.
- Tags that begin with `v` are releases. A tag such as `v0.1.0-rc1` is a pre-release.
- Release notes go to GitHub Releases, grouped as Added, Changed, Removed and Fixed. Each change names its pull request and its ADR, with absolute links to ADRs.
