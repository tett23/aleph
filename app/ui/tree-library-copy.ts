// Copy a file-tree asset into the shared library using its existing plan/apply transaction.
import { withCause } from "../messages.ts";
import { basename } from "../path.ts";

const ASSET = /\.(emet|wasm|otf|ttf|ttc|otc|woff|woff2|png|jpe?g|svg|pdf)$/i;

export const offersSharedCopy = (path: string, dir: boolean, shared: string): boolean =>
  !dir && ASSET.test(path) && (!shared || (path !== shared && !path.startsWith(`${shared}/`)));

type Plan = {
  revision: string;
  overwrite: boolean;
  changes: { path: string; state: "same" | "changed" | "absent" | "manifest" }[];
};

type Call = (command: string, args: Record<string, unknown>) => Promise<unknown>;
type Notice = (notice: { message: string; level: "info" | "error" }) => void;

export const copyTreeAsset = async (source: string, shared: string, call: Call, notice: Notice): Promise<void> => {
  if (!shared) {
    notice({ message: "error[A07163]: 共有ライブラリが設定されていないため、コピーできません。ライブラリの「フォルダを選ぶ…」か「フォルダを作る…」で、共有ライブラリを決めてください", level: "error" });
    return;
  }
  if (!offersSharedCopy(source, false, shared)) return;
  try {
    const plan = await call("library_plan", {source, target: shared}) as Plan;
    const changed = plan.changes.find(change => change.state === "changed");
    if (plan.overwrite || changed) {
      notice({ message: `error[A07164]: ${basename(changed?.path ?? source)} と同名で内容が異なるアセットが共有ライブラリにあるため、コピーを中止しました。ライブラリの「コピー内容を確認…」で差を確かめてから、コピーしてください`, level: "error" });
      return;
    }
    if (plan.changes.every(change => change.state === "same")) {
      notice({ message: `${basename(source)} は既に共有ライブラリにあります`, level: "info" });
      return;
    }
    await call("library_apply", {source, target: shared, revision: plan.revision, overwrite: false});
    notice({ message: `${basename(source)} を共有ライブラリにコピーしました`, level: "info" });
  } catch (error) {
    notice({ message: withCause(`error[A07165]: ${basename(source)} を共有ライブラリにコピーできませんでした。括弧の中の理由を確かめてから、もう一度コピーしてください`, error), level: "error" });
  }
};
