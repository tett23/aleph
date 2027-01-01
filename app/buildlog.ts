import { EXPORT_STATES_PLACE } from "./exportstates.ts";
import type { Out } from "./api.ts";
import { esc } from "./esc.ts";
import type { PublicationFormat } from "./preview/publication.ts";

export type BuildOutputFile = {
  path: string;
  format: PublicationFormat;
  label: string;
};

type BuildLog = {
  args: string[];
  result: { state: "running" } | { state: "finished"; out: Out } | { state: "failed"; reason: string };
  outputs?: BuildOutputFile[];
};

export const createBuildLogs = () => {
  const latest = new Map<string, BuildLog>();
  return {
    get: (project: string) => latest.get(project),
    run: async (project: string, args: string[], execute: () => Promise<Out>): Promise<Out> => {
      latest.set(project, { args, result: { state: "running" } });
      try {
        const out = await execute();
        latest.set(project, { args, result: { state: "finished", out } });
        return out;
      } catch (error) {
        const reason = String(error);
        latest.set(project, { args, result: { state: "failed", reason } });
        return { code: -1, stdout: "", stderr: reason };
      }
    },
    setOutputs: (project: string, outputs: BuildOutputFile[]) => {
      const cur = latest.get(project);
      if (cur) cur.outputs = outputs;
    },
  };
};

/** Shows a project's build/, or says that nothing was exported yet: a preview makes no build/ (docs/adr/0377). */
export const revealBuild = async (path: string, to: { exists: (path: string) => Promise<boolean>; reveal: (path: string) => void; tell: (message: string) => void }) => {
  // a folder that cannot be looked for is tried, and the reason is shown
  if (await to.exists(path).catch(() => true)) to.reveal(path);
  else to.tell("まだ書き出していません。「ビルド」を押してください");
};

export const revealBuildAction = (project: string, reveal: (path: string) => void) => ({
  label: "Finder で表示",
  run: () => reveal(`${project}/build`),
});

export const renderBuildLog = ({ args, result, outputs }: BuildLog) => {
  const command = `<dt>実行コマンド</dt><dd>golem ${esc(args.join(" "))}</dd>`;
  const status = result.state === "running" ? "実行中" : result.state === "failed" ? `起動失敗　${esc(result.reason)}` : `終了コード ${result.out.code}`;
  const output = result.state === "finished" ? `<dt>標準出力</dt><dd>${esc(result.out.stdout)}</dd><dt>標準エラー出力</dt><dd>${esc(result.out.stderr)}</dd>` : "";
  const files = outputs && outputs.length > 0
    ? `<dt>生成ファイル</dt><dd>${EXPORT_STATES_PLACE}<ul class="build-outputs">${outputs.map((f) =>
      `<li><span>${esc(f.label)}</span> <button type="button" class="btn small" data-open-output-preview="${esc(f.path)}" data-output-format="${esc(f.format)}">プレビューで開く</button></li>`
    ).join("")}</ul></dd>`
    : "";
  return `<dl class="buildlog">${command}<dt>状態</dt><dd>${status}</dd>${files}${output}</dl>`;
};
