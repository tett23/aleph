// The texts of the empty states (docs/adr/0279, docs/design-principles.md): what an
// area says when it has no item to show, or null when it has items. No DOM and no Tauri.

/** The Git panel's history, by the number of commits. */
export const historyEmptyText = (count: number): string | null => (count === 0 ? "コミットはまだありません" : null);

/** The plot table, by all its rows, the rows the filter leaves and the subplot filtered by. */
export const plotTableEmptyText = ({ total, shown, filter }: { total: number; shown: number; filter: string | null }): string | null =>
  shown > 0
    ? null
    : total === 0 || filter === null
      ? "シーンはまだありません。下の「シーンを足す」で足します"
      : `サブプロット「${filter}」のシーンはありません。「すべて」で絞り込みを外します`;

/** The search results, by the search term and the number of matches. */
export const searchEmptyText = (query: string, count: number): string | null =>
  query === "" ? "検索語を入れてください" : count === 0 ? "一致する箇所はありません" : null;
