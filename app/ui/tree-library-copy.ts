// Copy a file-tree asset into the shared library using its existing plan/apply transaction.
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
type Notice = (message: string, level: "info" | "error") => void;

export const copyTreeAsset = async (source: string, shared: string, call: Call, notice: Notice): Promise<void> => {
  if (!shared) {
    notice("先に管理画面で共有ライブラリを設定してください", "error");
    return;
  }
  if (!offersSharedCopy(source, false, shared)) return;
  try {
    const plan = await call("library_plan", {source, target: shared}) as Plan;
    const changed = plan.changes.find(change => change.state === "changed");
    if (plan.overwrite || changed) {
      notice(`${basename(changed?.path ?? source)} と同名で内容が異なるアセットがあるため、コピーを中止しました`, "error");
      return;
    }
    if (plan.changes.every(change => change.state === "same")) {
      notice(`${basename(source)} は既に共有ライブラリにあります`, "info");
      return;
    }
    await call("library_apply", {source, target: shared, revision: plan.revision, overwrite: false});
    notice(`${basename(source)} を共有ライブラリにコピーしました`, "info");
  } catch (error) {
    notice(`共有ライブラリにコピーできませんでした: ${String(error)}`, "error");
  }
};
