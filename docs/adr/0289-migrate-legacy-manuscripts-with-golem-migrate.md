# ADR 0289: `golem migrate` で旧記法の原稿を移行する

Status: accepted-pending

## 文脈

Golem は従来 `golem fmt` に含めていた旧記法の書き換えを分離し、独立した `golem migrate` サブコマンドを導入した（[Golem root ADR 0657](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0657-migrate-notation-with-named-rules.md)、[Golem root ADR 0691](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0691-stop-migration-when-a-legacy-form-has-no-mapping.md)）。
また、LSP の `textDocument/formatting` からも旧記法移行が分離された。

しかし、現在の Aleph は `golem fmt` しか呼び出せないため、旧記法を含む `.gm` 原稿をプロジェクト内で移行する手段がない。
本 ADR では、コマンドガードに `golem migrate` を追加し、確認（`--check`）と移行の実行を Aleph から安全に行えるようにする。

## 調査した事項

Golem コミット `6ba6ce1fd` の [modules/golem-cli/app/Main.hs](https://github.com/tett23/golem/blob/6ba6ce1fd/modules/golem-cli/app/Main.hs#L204-L210,L293) と [仕様書](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/specifications.md#L11408-L11485) は、`golem migrate [--rule <NAME>]... [--check] [FILE...]` と `golem migrate --list` を提供している。
`--list` は利用可能な規則名、既定適用の有無、説明、根拠 ADR をタブ区切りで出力する。
`--check` はファイルを書き換えずに変更対象を示す。
`--rule` は複数回指定でき、省略時は既定で有効な規則を適用する。

一方、Aleph の [src-tauri/src/guard.rs](../../src-tauri/src/guard.rs#L274-L314,L333-L351) は `("golem", "migrate")` を許可しておらず、`positionals` 関数は同じオプション名の複数回指定を拒否する実装になっている。
また、[app/lsp/mount.ts](../../app/lsp/mount.ts#L375) は `golem fmt` を直接呼び出して整形後のファイルを読み戻している。

## 実装すること

### コマンドガードでの `golem migrate` 許可

`src-tauri/src/guard.rs` に `("golem", "migrate")` を追加する。
許可するオプションは、`--list`（`Takes::Nothing`）、`--check`（`Takes::Nothing`）、および `--rule <NAME>`（英小文字、数字、ハイフンのみから成る規則名、複数回指定可）とする。
`--list` を指定したときは `--check`、`--rule`、および位置引数の指定を拒否する。
位置引数には任意の数のファイル（`--check` 時は `Access::Read`、それ以外は `Access::Write`）を許可し、省略時はプロジェクト全体を対象とする。

### 移行の確認と適用 UI

コマンドパレットまたはプロジェクト操作に「旧記法を移行…」を追加する。
実行前に開いている対象ファイルに未保存の変更がある場合は、ディスク上の書き換えと競合しないよう保存を促すか実行を止める。
`golem migrate --list` で規則一覧を取得し、`golem migrate --check` で書き換え対象と診断（`G03333`、`G03336`、`G03337` など移行先が決まらない旧記法のエラーを含む）を確認したうえで、利用者の承認を得てから `golem migrate` を実行する。

書き換えが成功したら、開いているエディタの内容をディスクから再読み込みし、必要に応じて `golem fmt` による整形案内を行う。
`golem migrate` が移行不能の診断で非ゼロ終了した場合は、該当箇所を問題パネルへ表示する。

## 実装しないこと

保存時の自動 `golem migrate` 実行（`golem fmt` とは異なり原稿の意味や記法を変える操作であるため）、および移行後の自動コミットは行わない。

## 型とデータ構造

`src-tauri/src/guard.rs` において、`--rule` のように複数回指定できるオプションを表す仕組みを追加する。

```rust
enum Takes {
    Nothing,
    OneOf(&'static [&'static str]),
    Dpi,
    Path(Access),
    /// 規則名 (`^[a-z0-9][a-z0-9-]*$`) を受け取り、複数回指定できる。
    RuleName,
}
```

`golem migrate --list` のパース結果は次の行構造で表す。

```ts
export type MigrateRule = {
  name: string;
  byDefault: boolean;
  description: string;
  adr: string;
};
```

## CLI の呼び出しとヘルプ

Aleph が呼び出す `golem migrate` の構文は次のとおりである。

```text
golem migrate --list
golem migrate [--rule <name>]... [--check] [file...]
```

## 不変条件

- I1: `guard.rs` は `golem migrate` に対して `--list`（単独のみ）、`--check`、規則名規約を満たす複数の `--rule`、および到達範囲内のファイルパスだけを許可する。
- I2: `--list` と `--check` の実行はプロジェクト内のどのファイルも書き換えない。
- I3: 未保存の変更があるファイルに対して `golem migrate`（`--check` なし）を実行しない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `golem migrate --list` | `guard.rs` が許可し、ファイルを変更しない | I1, I2 |
| `golem migrate --rule ruby-0511 --rule import-star-0451 --check ch1.gm` | `guard.rs` が許可し、ファイルを変更しない | I1, I2 |
| `golem migrate --list --check` | `guard.rs` が拒否する | I1 |
| `golem migrate --rule ../bad` | `guard.rs` が拒否する | I1 |
| 未保存変更のある `ch1.gm` に対する移行実行 | 実行前に保存を促し、直接上書きしない | I3 |

## 受けいれ条件

- A1: 旧記法を含むプロジェクトで「旧記法を移行…」を実行し、`--check` での確認後に移行を適用して開いているシートの表示が更新されること、および移行不能な旧記法ではファイルが変更されず診断が表示されることを確認できる。

## テスト設計

`src-tauri/src/guard.rs` の単体テストで、`--list` 単独許可、`--list` と他引数の併用拒否、複数 `--rule` の許可、不正規則名および到達範囲外パスの拒否を検証する。
フロントエンドの単体テストで、`--list` 出力のパース、未保存ファイルがある場合の実行抑止、および失敗時の問題パネル連携を検証する。

## トレードオフ

自動保存や保存時整形に組み込まず明示的なコマンドとしたため、旧記法の自動解消は起きない。
一方で、書き手の意図しない記法書き換えや未保存編集との衝突を防ぎ、移行不能エラーも確認しながら段階的に移行できる。

## 参考文献

- [Golem root ADR 0657: 名前付き規則による記法移行](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0657-migrate-notation-with-named-rules.md)
- [Golem root ADR 0691: 移行先がない旧記法での移行停止](https://github.com/tett23/golem/blob/6ba6ce1fd/docs/adr/0691-stop-migration-when-a-legacy-form-has-no-mapping.md)
