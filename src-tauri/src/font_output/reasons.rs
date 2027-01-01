//! The reasons ktav gives for refusing a font, as what the writer reads: why the font cannot be
//! used, and what to do next (docs/adr/0365).

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) struct Reason {
    /// The head of the text, with its code.
    pub why: &'static str,
    /// What follows `why` in the same text, so it has no code.
    pub next: &'static str,
}

const fn reason(why: &'static str, next: &'static str) -> Reason {
    Reason { why, next }
}

const READ: &str = "「出力フォントを確認…」で規約を読んで、この出力での使用を許可してください"; // ADR 0376: no code
const ANOTHER: &str = "別の書体に替えてください"; // ADR 0376: no code
const ANOTHER_EDITION: &str = "別の書体に替えるか、この出力に使える版を配布元に求めてください"; // ADR 0376: no code

/// A font of a ktav that cannot take a permission for terms the writer has read.
pub(super) const KTAV_TOO_OLD: Reason = reason(
    "error[A09030]: この Aleph が使っている ktav は、規約を読んで許可する操作に対応していません",
    "Aleph を更新するか、設定の「Golem・shem・ktav・Sofel」で新しい ktav を選んでください", // ADR 0376: no code
);

/// Where the writer finds the details of a refusal that stopped a build.
pub(super) const DETAILS: &str = "詳しくは「出力フォントを確認…」で確かめられます"; // ADR 0376: no code

/// The reason of a font that a permission can still enable.
pub(super) fn eligible(code: &str) -> Reason {
    let why = match code {
        "permission_terms_changed" => "error[A09018]: 規約が、許可したときから変わりました",
        "license_document_not_specific" => "error[A09019]: 隣のライセンス文書が、この書体のものか確かめられません",
        "license_review_required" => {
            "error[A09020]: このライセンスの条文を PDF への埋め込みにどう当てはめるか、確認が要ります"
        }
        _ => "error[A09017]: ライセンスを自動では確かめられません",
    };
    reason(why, READ)
}

/// The reason of a font that no permission can enable.
pub(super) fn denied(code: &str) -> Reason {
    match code {
        "embedding_restricted" => reason(
            "error[A09021]: フォントの設定が、この出力への埋め込みか同梱を禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_no_subsetting" => reason(
            "error[A09022]: フォントの設定が、使う文字だけの埋め込みを禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_bitmaps_only" => reason(
            "error[A09023]: フォントの設定が、輪郭の埋め込みを禁じています",
            ANOTHER_EDITION,
        ),
        "embedding_unverified" => reason(
            "error[A09024]: フォントの埋め込みの設定を読み取れません",
            "配布元からフォントを入手しなおすか、別の書体に替えてください", // ADR 0376: no code
        ),
        "license_conflict" => reason(
            "error[A09025]: フォントの中のライセンスと、隣の文書のライセンスが食い違っています",
            "配布元で正しいライセンス文書を確かめて、置き換えてください", // ADR 0376: no code
        ),
        "license_review_required" => reason(
            "error[A09026]: このライセンスのフォントを、この出力に使ってよいかの決まりがありません",
            ANOTHER,
        ),
        "font_changed" => reason(
            "error[A09027]: フォントのファイルが、確かめたときから変わりました",
            "元のファイルに戻すか、「許可の内容…」で前の許可を取り消してから、規約を読んで許可してください", // ADR 0376: no code
        ),
        "font_unavailable" | "invalid_font" => reason(
            "error[A09028]: フォントのファイルを読めません",
            "フォントのファイルを入れなおしてください", // ADR 0376: no code
        ),
        _ => reason(
            "error[A09029]: この書体を出力に使えるか確かめられません",
            "別の書体に替えてください。直らないときは、詳細の文を添えて https://github.com/tett23/aleph/issues に報告してください", // ADR 0376: no code
        ),
    }
}
