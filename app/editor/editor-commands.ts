// The editor's commands with their labels, icons and default keys: the palette's, and the keys of
// a sheet window, which has no palette (docs/adr/0236 9).
export const EDITOR_COMMANDS: readonly [id: string, label: string, icon: string, keys?: string[], menu?: boolean][] = [
  ["editor.undo", "取り消す", "refresh-cw", ["Mod-z"]],
  ["editor.redo", "やり直す", "refresh-cw", ["Mod-Shift-z", "Mod-y"]],
  ["editor.selectAll", "すべて選ぶ", "list", ["Mod-a"]],
  ["editor.find", "シートの中を検索と置換", "search", ["Mod-f"]],
  ["editor.indent", "字下げ", "chevron-right", ["Tab"]],
  ["editor.outdent", "字下げを戻す", "chevron-down", ["Shift-Tab"]],
  ["editor.complete", "補完", "sparkles", ["Ctrl-Space"]],
  // the macOS editing keys, which only the Canvas editor has (docs/adr/0182)
  ["editor.moveToLineStart", "行頭に移動", "arrow-right-left", ["Ctrl-a"]],
  ["editor.moveForward", "次の文字へ移動", "arrow-right-left", ["Ctrl-f"]],
  ["editor.moveBackward", "前の文字へ移動", "arrow-right-left", ["Ctrl-b"]],
  ["editor.moveDown", "次の表示行へ移動", "arrow-up-down", ["Ctrl-n"]],
  ["editor.moveUp", "前の表示行へ移動", "arrow-up-down", ["Ctrl-p"]],
  ["editor.deleteForward", "後の一文字を削除", "x", ["Ctrl-d"]],
  ["editor.deleteBackward", "前の一文字を削除", "x", ["Ctrl-h"]],
  ["editor.deleteToLineEnd", "行末まで削除", "x", ["Ctrl-k"]],
  ["editor.deleteWordBackward", "前の一語を削除", "x", ["Alt-Backspace"]],
  ["editor.deleteToDisplayLineStart", "表示行の先頭まで削除", "x", ["Mod-Backspace"]],
  // the gutter's marks and the hovers from the keyboard, in both editors (docs/adr/0197)
  ["editor.nextProblem", "次の問題", "chevron-down", ["Mod-Alt-."]],
  ["editor.previousProblem", "前の問題", "chevron-down", ["Mod-Alt-,"]],
  ["editor.nextChange", "次の変更", "chevron-down", ["Mod-Alt-]"]],
  ["editor.previousChange", "前の変更", "chevron-down", ["Mod-Alt-["]],
  ["editor.showLineDependencies", "カーソルの行の係り受けを表示", "eye", ["Mod-Shift-u"]],
  ["editor.showHover", "ホバーを表示", "eye", ["Mod-Shift-i"]],
  // the definition of the name at the caret (docs/adr/0277); no function key (docs/adr/0197)
  ["editor.gotoDefinition", "定義へ移動", "arrow-up-right", ["Mod-Alt-d"]],
  ["editor.showChange", "変更内容を表示", "eye"],
  ["editor.openChangeInDiffTab", "差分タブで開く", "external-link"],
];
