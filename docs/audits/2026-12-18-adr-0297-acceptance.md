# [ADR 0297](../adr/0297-zero-test-skip-budget.md) 受け入れ監査記録

[ADR 0297](../adr/0297-zero-test-skip-budget.md) の実装（PR `#482`、`232818b`）について、受け入れ条件 A1・A2 と `bin/budget-check` 連携（[assistant-bench.yml](../../.github/workflows/assistant-bench.yml)）を確認した。自動で確かめる予算条件であるため、dotfiles の仕組み（`bin/budget-check`）に従い `Status: accepted` とし、現在の超過（`shem.test.ts` の 3 件スキップ）は予算違反 Issue で追跡する。

## 確認結果

| 項目 | 結果 | 基準 | 判定 |
| --- | --- | --- | --- |
| `scripts/count-test-skips.test.ts` | 5 passed, 0 failed | [ADR 0297](../adr/0297-zero-test-skip-budget.md) I1・I2 の境界条件全通過 | 合格 |
| `node --test` (`app/`, `bench/`, `scripts/`) | `tests 2028`, `pass 2024`, `fail 1` (ローカル `.claude/worktrees` 検出のみ), `skipped 3` | `skipped 3`（[shem.test.ts](../../app/preview/proof/shem.test.ts) L32, L52, L72） | 計測確認済み（予算超過 `3 > 0`） |
| `docs/budgets.md` 表形式 | `| テストのスキップ | ... | <= | 0 | sh scripts/count-test-skips.sh | [ADR 0297](../adr/0297-zero-test-skip-budget.md) A1 |` | `bin/budget-check` 形式と参照一致 | 合格 |
| `assistant-bench.yml` `budget-measure` | `npm ci` と `Install Rust` を追加 | `sh scripts/test-ci-workflows.sh` 通過 | 合格 |
