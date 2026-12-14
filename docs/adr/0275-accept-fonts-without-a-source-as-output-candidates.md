# ADR 0275: 配布元の無いフォントも出力フォントの版の候補にする

Status: accepted-pending

## 文脈

[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) は、版の記録が無いプロジェクトでは、ktav で版を照合して利用者に確定させてから出力すると決めた。
Aleph は、その版の候補を ktav の `search` の行から作る（[`src-tauri/src/font_output.rs:769-785`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/src-tauri/src/font_output.rs#L769-L785)）。
ところが ktav は、ローカルの索引のフォントの `source` を `null` で返す。
Aleph は `source` を文字列として読むので、`null` の行を読めない。
その結果、配布元の無いフォントは、候補の一覧から何も告げられずに消える。
ほかに候補が無ければ、出力フォントの確認は「一致する版がありません」の誤りで終わり、利用者には理由が分からない。
この ADR は、`source` が `null` の行も候補として読み、候補の説明に配布元の無いことを示すと決める。

## 調査した事項

コードは、aleph のコミット `4300815`（PR #405）と、ktav のコミット `acba0e0`（`origin/main`）で読んだ。
Aleph が同梱する ktav は v1.0.0-rc7 である（[`tools.versions:12`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/tools.versions#L12)）。
rc7 でも、下に挙げる ktav の `src/model.rs` の 99 行目と `src/local.rs` の 312 行目は同じである。

ktav の `search` と `show` の行は `FontSearchEntry` で、`FontInfo` を `#[serde(flatten)]` で含む（[ktav `src/library.rs:57-59`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/library.rs#L57-L59)、[ktav `src/bin/ktav.rs:698-733`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/bin/ktav.rs#L698-L733)）。
`FontInfo` は `source` を `Option<String>` で持ち、`skip_serializing_if` を付けていない（[ktav `src/model.rs:99`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/model.rs#L99)）。
そのため、`source` が `None` の行は、JSON で `"source": null` になる。
flatten した `Option` の `None` が `null` で出ることは、小さな serde のプログラムで確かめた。
ktav の実バイナリの出力では確かめていない。

`search` の出力で `source` が `None` になるのは、ローカルの索引のフォントだけである（[ktav `src/local.rs:312`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/local.rs#L312)、`origin` は `Local`）。
システムのフォント、カタログ、取り込んだフォントは、`source` に値を入れる（[ktav `src/system.rs:412`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/system.rs#L412)、[ktav `src/catalog.rs:363`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/catalog.rs#L363)、[ktav `src/imports.rs:421`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/imports.rs#L421)）。
ローカルの索引のフォントは、`license_unconfirmed` が真で出る（[ktav `src/local.rs:319`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/local.rs#L319)）。

Aleph の `Candidate` は、`source` を `String` で持つ（[`src-tauri/src/font_output.rs:78`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/src-tauri/src/font_output.rs#L78)）。
`serde_json` は、`null` を `String` に読もうとすると失敗する。
これも小さな serde のプログラムで確かめた。
`Option<String>` なら、`null` もキーが無い場合も、属性なしで `None` になる。
版を並べる処理は、読めない行を `continue` で飛ばす（[`src-tauri/src/font_output.rs:772-774`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/src-tauri/src/font_output.rs#L772-L774)）。
記録の処理は、選んだ候補を `ktav show` で引き直して同じ型で読むので、同じ行を渡せば読み取りの失敗になる（[`src-tauri/src/font_output.rs:884-885`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/src-tauri/src/font_output.rs#L884-L885)、[`src-tauri/src/lib.rs:2855-2859`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/src-tauri/src/lib.rs#L2855-L2859)）。

画面の側では、TypeScript の型 `OutputFontCandidate` が `source` を `string` としている（[`app/api.ts:54`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/app/api.ts#L54)）。
候補の説明は `describeVersion` が作り、`source` を `filter(Boolean)` に通して「 · 」でつなぐ（[`app/projectbuildmount.ts:44-45`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/app/projectbuildmount.ts#L44-L45)）。
候補が一つのときは選ぶ画面を出さず、確定の画面の要約にだけ説明が出る（[`app/projectbuildmount.ts:113-117`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/app/projectbuildmount.ts#L113-L117)）。
候補が一つも無いときは「一致する版がありません」の誤りになる（[`app/projectbuildmount.ts:104-108`](https://github.com/tett23/aleph/blob/4300815092c863e70d164eb7b6790f8643ae9098/app/projectbuildmount.ts#L104-L108)）。

この食い違いは、PR #246 が ktav v1.0.0-rc3 を前提に書いた時点からある。
rc3 でも、ktav の `source` は `Option<String>` で、ローカルの索引のフォントは `None` である。

## 実装すること

- `Candidate` の `source` を `Option<String>` にする。
- `OutputFontCandidate` の `source` を `string | null` にする。
- `describeVersion` は、`source` が `null` のとき、配布元の位置に「配布元: 記録なし」と書く。
  `source` が文字列のときは、今までどおり値だけを書く。
  例は「Example · Regular · 1.0 · system · OFL」と「Example · Regular · 配布元: 記録なし」である。
- 配布元の無いことを理由に、候補から外したり、出力を止めたりしない。
  出力してよいかは、これまでどおり [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) と [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md) の照合で決める。
- 仕様書の「ビルド」の節の、[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) を引く出力フォントの項に、配布元の無い候補の説明を書く。

この ADR は、[ADR 0178](0178-check-font-licenses-and-digests-before-output.md) と [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md) を実装する PR #405 のマージの後に出す。
二つの ADR は、それまで `origin/main` に無い。

## 実装しないこと

- ktav の側で `source` を必ず埋めること。
- 配布元の有無を、出力を許すかどうかの条件にすること。
- `Candidate` として読めない行を数えて画面に出すこと。
  この ADR の後は、今の ktav が出す行はどれも読めるので、読めない行は ktav の形が変わったときにだけ起こる。
  その扱いは、そのときに別の ADR で決める。
- `source_url` など、Aleph が今使っていないフィールドを読むこと。

## 型とデータ構造

```rust
#[derive(Clone, Debug, Deserialize, Serialize)]
pub(crate) struct Candidate {
    id: String,
    face: u32,
    sha256: String,
    available: bool,
    family: String,
    style: String,
    source: Option<String>,
    version: Option<String>,
    license_kind: Option<String>,
    #[serde(default)]
    licenses: Vec<Document>,
}
```

```ts
export type OutputFontCandidate = {
  id: string; family: string; style: string; source: string | null; version: string | null;
  license_kind: string | null; licenses: { path: string; sha256: string }[];
};
```

## 不変条件

- I1: `search` の行で、`source` が `null` か無いことのほかは `Candidate` の形を満たし、`available` が真で、フェイスと SHA-256 がプロジェクトのフォントと同じものは、`review` の返す版の候補に入る。
- I2: `source` が `null` の候補を選んで `remember` に渡すと、`source` が `null` であることを理由に失敗しない。
- I3: 候補の説明は、`source` が `null` のとき「配布元: 記録なし」を含み、文字列のときその文字列を含み「配布元: 記録なし」を含まない。

| 入力 | 期待 | 不変条件 |
| --- | --- | --- |
| `search` の結果が空 | 候補は空 | I1 |
| `source` が文字列の行が一つ | 候補に入り、説明に配布元の文字列が出る | I1, I3 |
| `source` が `null` の行が一つ（ローカルの索引のフォント） | 候補に入り、説明に「配布元: 記録なし」が出る | I1, I3 |
| `source` のキーが無い行が一つ | 候補に入る | I1 |
| `source` が `null` で、`available` が偽の行 | 候補に入らない | I1 |
| `source` が `null` で、SHA-256 が違う行 | 候補に入らない | I1 |
| `source` が `null` の候補を選んで記録 | 記録に成功する | I2 |

## 受けいれ条件

- A1: `src-tauri/src/font_output/tests.rs` の I1 と I2 のテストと、`app/projectbuild.test.ts` の I3 のテストが通る。
- A2: ローカルの索引に登録したフォントをプロジェクトに置くと、Aleph の版の確認で、そのフォントが「配布元: 記録なし」の候補として出て、記録できる。
  この確かめは Mac の Aleph の画面で手で行う。

## テスト設計

- `adr0275_i1_a_candidate_without_a_source_is_listed`：`review` に渡す `ktav` のクロージャが、`source` が `null` の行、キーの無い行、`available` が偽の行、SHA-256 の違う行を返すとき、前の二つだけが候補に入ることを確かめる。
- `adr0275_i2_a_candidate_without_a_source_can_be_remembered`：`remember` に渡す `lookup` が `source` が `null` の行を返すとき、記録が成功することを確かめる。
- `ADR 0275 I3: 配布元の無い候補の説明に「配布元: 記録なし」を出す`：`describeVersion` を export し、`source` が `null` の候補と文字列の候補の説明を確かめる。
- I1、I2、I3 のテストは、実装の前に、今のコードで失敗することを確かめる。
- A2（手で確かめる）：
  1. `ktav` でフォントのディレクトリをローカルの索引に登録する。
  2. 同じフォントのファイルを Golem のプロジェクトに置き、`manifest.toml` から使う。
  3. ビルド設定の「出力フォントを確認…」を開き、「ktav にある版を検索…」を選ぶ。
  4. 候補が二つ以上なら選ぶ画面に、一つなら確定の画面の要約に、「配布元: 記録なし」の説明が出ることを確かめる。
  5. 確定し、プロジェクトに版の記録ができることを確かめる。

## トレードオフ

- 利点：ローカルの索引のフォントも版として選べ、候補が何も告げられずに消えることが無くなる。
- 欠点：ローカルの索引のフォントは `license_unconfirmed` が真で出るので、版を記録できても、出力できるとは限らない。
  出力の可否は [ADR 0178](0178-check-font-licenses-and-digests-before-output.md) と [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md) の照合で決まり、記録の後のビルドの結果は、実行して確かめていない。
  版の記録と出力の可否は別の判定なので、受けいれる。
- 欠点：`Candidate` として読めない行は、これまでどおり何も告げられずに飛ばされる。
  今の ktav ではこの行が出ないので、受けいれる。

## 参考文献

- [ADR 0178](0178-check-font-licenses-and-digests-before-output.md)：出力の前にフォントのライセンスとダイジェストを確かめる。
- [ADR 0179](0179-confirm-output-permission-for-one-font-edition.md)：フォントの版と用途を指定して出力の許可を記録する。
- [ktav の `FontInfo`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/model.rs)：`source` を `Option<String>` で持つ。
- [ktav の `FontSearchEntry`](https://github.com/tett23/ktav/blob/acba0e095172d098462ecb1bf4449537155d27e3/src/library.rs)：`search` と `show` の行の形。
