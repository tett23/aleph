//! The reasons ktav gives for refusing a font, as what the writer reads: why the font cannot be
//! used, and what to do next (docs/adr/0365).

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct Reason {
    pub why: &'static str,
    pub next: &'static str,
}

const fn reason(why: &'static str, next: &'static str) -> Reason {
    Reason { why, next }
}

const READ: &str = "「出力フォントを確認…」で規約を読んで、この出力での使用を許可してください";
const ANOTHER: &str = "別の書体に替えてください";
const ANOTHER_EDITION: &str = "別の書体に替えるか、この出力に使える版を配布元に求めてください";

/// A font of a ktav that cannot take a permission for terms the writer has read.
pub(super) const KTAV_TOO_OLD: Reason = reason(
    "この Aleph が使っている ktav は、規約を読んで許可する操作に対応していません",
    "Aleph を更新するか、設定の「Golem・shem・ktav・Sofel」で新しい ktav を選んでください",
);

/// Where the writer finds the details of a refusal that stopped a build.
pub(super) const DETAILS: &str = "詳しくは「出力フォントを確認…」で確かめられます";

/// The reason of a font that a permission can still enable.
pub(super) fn eligible(code: &str) -> Reason {
    let why = match code {
        "permission_terms_changed" => "規約が、許可したときから変わりました",
        "license_document_not_specific" => "隣のライセンス文書が、この書体のものか確かめられません",
        "license_review_required" => {
            "このライセンスの条文を PDF への埋め込みにどう当てはめるか、確認が要ります"
        }
        _ => "ライセンスを自動では確かめられません",
    };
    reason(why, READ)
}

/// The reason of a font that no permission can enable.
pub(super) fn denied(code: &str) -> Reason {
    match code {
        "embedding_restricted" => reason(
            "フォントの設定が、この出力への埋め込みか同梱を禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_no_subsetting" => reason(
            "フォントの設定が、使う文字だけの埋め込みを禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_bitmaps_only" => reason(
            "フォントの設定が、輪郭の埋め込みを禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_unverified" => reason(
            "フォントの埋め込みの設定を読み取れません",
            "配布元からフォントを入手しなおすか、別の書体に替えてください",
        ),
        "license_conflict" => reason(
            "フォントの中のライセンスと、隣の文書のライセンスが食い違っています",
            "配布元で正しいライセンス文書を確かめて、置き換えてください",
        ),
        "license_review_required" => reason(
            "このライセンスのフォントを、この出力に使ってよいかの決まりがありません",
            ANOTHER,
        ),
        "font_changed" => reason(
            "フォントのファイルが、確かめたときから変わりました",
            "元のファイルに戻すか、「許可の内容…」で前の許可を取り消してから、規約を読んで許可してください",
        ),
        "font_unavailable" | "invalid_font" => reason(
            "フォントのファイルを読めません",
            "フォントのファイルを入れなおしてください",
        ),
        _ => reason(
            "この書体を出力に使えるか確かめられません",
            "別の書体に替えてください。直らないときは、詳細の文を添えて https://github.com/tett23/aleph/issues に報告してください",
        ),
    }
}
