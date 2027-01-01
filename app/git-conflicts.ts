// The conflicted files the writer has not settled (docs/adr/0366): the panel's list, the notice and
// the question's text, apart from the calls and the DOM, so that they are tested with node --test.
import { esc } from "./esc.ts";
import type { ChoiceReason, GitUnsettled } from "./git-ipc.ts";

const REASONS: Record<ChoiceReason, string> = {
  binary: "文字のファイルではないので、合わせられません",
  oneSide: "一方で消され、もう一方で直されています",
  notMerged: "文として合わせないファイルです",
};

const range = ({ start, end }: { start: number; end: number }) => `${start} 行目から ${end} 行目`;

const unmarked = (unsettled: readonly GitUnsettled[]) => unsettled.filter((file) => file.kind === "choice");

/** Every place with the marks of a conflict, in the order of the list. */
const marked = (unsettled: readonly GitUnsettled[]) =>
  unsettled.flatMap((file) => (file.kind === "marks" ? file.places.map((place) => ({ path: file.path, place })) : []));

/** The list in the Git panel; a string is the reason why it could not be read. */
export const conflictsHtml = (unsettled: readonly GitUnsettled[] | string): string => {
  if (typeof unsettled === "string") return `<p class="ng">${esc(unsettled)}</p>`;
  if (!unsettled.length) return '<p class="conflicts-done">競合はすべて直っています。コミットすると、統合が終わります。</p>';
  const files = unsettled.map((file) => {
    const about = file.kind === "marks"
      ? file.places.map((place) => `<button type="button" class="place" data-a="place" data-path="${esc(file.path)}" data-line="${place.start}">${range(place)}</button>`).join("")
      : `<span class="why">${REASONS[file.reason]}</span>`;
    return `<li><span class="path">${esc(file.path)}</span>${about}</li>`;
  });
  return `<ul class="conflicts" aria-label="競合が決まっていないファイル">${files.join("")}</ul>`;
};

export type MarksNotice = { message: string; level: "error"; path: string; line: number };

/** What a commit stopped by the marks tells, and the first place to open; null when no file has a mark. */
export const marksNotice = (unsettled: readonly GitUnsettled[]): MarksNotice | null => {
  const places = marked(unsettled);
  if (!places.length) return null;
  const [{ path, place }] = places;
  const more = places.length > 1 ? `（ほか ${places.length - 1} か所）` : "";
  return {
    message: `error[A02023]: Git の競合の跡が残っているため、コミットしませんでした。${path} の ${place.start} 行目から ${place.end} 行目${more}です。残す文だけにして、<<<<<<< から >>>>>>> までの印の行を消してから、もう一度コミットしてください。`,
    level: "error", path, line: place.start,
  };
};

/** The question about the files that cannot be merged as text. */
export const choiceQuestion = (unsettled: readonly GitUnsettled[]) => ({
  title: "次のファイルは、両方で変わりましたが、文として合わせられません。\n今あるファイルのまま決めて、コミットしますか。",
  message: unmarked(unsettled).map((file) => `${file.path}    ${REASONS[file.reason]}`).join("\n"),
  option: "今のファイルで決めてコミット",
  paths: unmarked(unsettled).map((file) => file.path),
});
