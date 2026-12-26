import { spawnSync } from "node:child_process";
import { release } from "node:os";
import { fileURLToPath } from "node:url";

const meanings = {
  "1.1.1": "本文と図の説明が画像と意味的に同等か", "1.4.1": "選択状態が色以外の視覚的手掛かりで分かるか",
  "2.4.3": "フォーカス順序が意味と操作を保つか", "2.5.7": "対応した単一ポインタ操作が実用上同じ機能を果たすか",
  "3.2.6": "複数画面の同じ種類のヘルプ導線が一貫しているか", "3.3.7": "同一プロセスで再入力を避けられるか",
  "3.3.8": "認証時の認知機能テストを代替できるか",
};

export function assessFocusTransition(step) {
  const review = (reason) => ({ ...step, status: "要確認", reason, lost: false });
  if (!step || !step.before?.dom || !step.after?.dom || step.before.dom === "未確認" || step.after.dom === "未確認") {
    return review("操作前後のフォーカス先が未確認");
  }
  if (!step.expectedOperationId || step.expectedOperationId === "未確認"
      || step.actualOperationId !== step.expectedOperationId || step.before.dom !== step.expectedOperationId) {
    return review("操作直前のフォーカスが対象ボタンにない");
  }
  if (step.kind === "replacement") {
    if (step.replacementCompleted !== true || step.before.dom === "未確認" || !step.waited?.includes("full replacement complete")) {
      return review("全ページ差し替えの前後または完了を確認できない");
    }
  } else if (step.key === "Enter" || step.key === "Space") {
    if (!step.expectedDisplay || step.beforeDisplay === step.afterDisplay || step.afterDisplay !== step.expectedDisplay) {
      return review("期待した表示状態の変更を確認できない");
    }
  } else if (step.key === "Tab" || step.key === "Shift+Tab") {
    if (!step.predictedDestination || step.predictedDestination === "未確認") {
      return review("画面上の順序から移動先を特定できない");
    }
    if (step.after.dom !== "BODY" && step.after.dom !== step.predictedDestination) {
      return review("移動先が予測した操作と異なる");
    }
  } else return review("キーの操作種別が未確認");
  const lost = step.after.dom === "BODY" && step.before.dom !== "BODY";
  return { ...step, status: lost ? "フォーカス喪失" : "観測済み", reason: "", lost };
}

export function candidateFixAssessment(identity) {
  return identity?.appKind === "installed-product" && identity.packageSourceConfirmed === true
    && identity.sourceCommit && identity.sourceCommit !== "未確認" && identity.executableSha256 && identity.executableSha256 !== "未確認"
    ? "比較可能" : "未確認";
}

export function assess(raw) {
  if (!raw || typeof raw.screen !== "string" || !raw.screen.trim()) throw Error("screen is required");
  if (typeof raw.scenario !== "string" || !raw.scenario.trim()) throw Error("scenario is required");
  const observed = raw.observations ?? {};
  const exercised = new Set(raw.exercised ?? []);
  const row = (criterion, key, scope, candidate = "要確認", extra = []) => ({
    criterion, screen: raw.screen, scenario: raw.scenario, scope,
    observed: observed[key] === undefined ? {} : { [key]: observed[key] },
    candidate: exercised.has(scope) ? candidate : "要確認",
    unverified: [meanings[criterion], ...extra],
  });
  const help = observed.help ?? [];
  const inconsistent = help.length >= 2 && help.some((item) => JSON.stringify(item.order) !== JSON.stringify(help[0].order));
  const drag = observed.drag ?? [];
  const noAlternative = drag.some((item) => item.dragResult !== item.pointerAlternativeResult);
  const dragRegistrations = observed.dragRegistrations ?? [];
  return [
    row("1.1.1", "content", "pdf-content", observed.content?.images?.some((image) => image.alt === "") ? "違反候補" : "要確認"),
    row("1.4.1", "selection", "selection", "要確認"),
    row("2.4.3", "focus", "keyboard-focus", observed.focus?.some((step) => assessFocusTransition(step).lost) ? "違反候補" : "要確認"),
    {
      ...row("2.5.7", "drag", "author-drag", noAlternative ? "違反候補" : drag.length === 0 && dragRegistrations.length === 0 ? "対象外候補" : "要確認", ["作者が登録した pointer/drag 操作を観測した範囲に限る"]),
      observed: { drag, dragRegistrations },
    },
    row("3.2.6", "help", "help-order", inconsistent ? "違反候補" : help.length >= 2 && help.every((item) => item.order.length === 0) ? "対象外候補" : "要確認", ["比較していない画面の順序"]),
    row("3.3.7", "reentry", "reentry", observed.reentry?.some((step) => step.repeated && !step.autofill && !step.choice) ? "違反候補" : "要確認", ["観測していない入力プロセス"]),
    row("3.3.8", "authentication", "authentication", observed.authentication?.cognitiveTest && !observed.authentication.alternative ? "違反候補" : "要確認", ["観測していない認証経路とパスワードマネージャー"]),
  ];
}

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { encoding: "utf8", timeout: 120_000, ...options });
  if (result.error || result.status !== 0) throw Error(`${command} exited ${result.status}: ${result.error ?? result.stderr}`);
  return result.stdout.trim();
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  try {
    const args = process.argv.slice(2);
    if (args.length !== 4 || args[0] !== "--screen" || args[2] !== "--fixture" || !args[1]) {
      throw Error("usage: node scripts/observe-wcag-manual.mjs --screen SCREEN --fixture app/fixtures/FILE.html");
    }
    const fixture = args[3];
    const output = run("sh", ["scripts/check-diff-hover-webkit.sh", fixture]);
    const raw = JSON.parse(output.split("\n").at(-1));
    if (raw.ok !== true) throw Error(`fixture failed: ${JSON.stringify(raw)}`);
    raw.screen = args[1];
    if (Array.isArray(raw.observations?.focus)) raw.observations.focus = raw.observations.focus.map(assessFocusTransition);
    const rows = assess(raw);
    const identity = {
      appKind: raw.appKind ?? "fixture", sourceCommit: raw.appKind === "installed-product" ? raw.sourceCommit ?? "未確認" : run("git", ["rev-parse", "HEAD"]),
      appVersion: raw.appVersion ?? "未確認", executableSha256: raw.executableSha256 ?? "未確認",
      packageSourceConfirmed: raw.packageSourceConfirmed === true,
      os: `${process.platform} ${release()}`, webview: raw.userAgent ?? "未確認",
      pdfId: raw.pdfId ?? "未確認", pdfPages: raw.pdfPages ?? "未確認",
    };
    const report = {
      commit: identity.sourceCommit, os: identity.os,
      webview: identity.webview, fixture, identity, candidateFixAssessment: candidateFixAssessment(identity),
      screen: raw.screen, scenario: raw.scenario, criteria: rows,
      focusLosses: raw.observations?.focus?.filter((step) => step.lost).length ?? 0,
    };
    console.log(JSON.stringify(report));
    console.log("| 基準 | 画面・操作 | 観測値 | 候補判定 | 未確認の意味判断 |");
    console.log("| --- | --- | --- | --- | --- |");
    for (const row of rows) {
      const value = JSON.stringify(row.observed);
      console.log(`| ${row.criterion} | ${row.screen} / ${row.scenario} / ${row.scope} | ${value.length > 180 ? value.slice(0, 180) + "… (JSON に全件)" : value} | ${row.candidate} | ${row.unverified.join("、")} |`);
    }
  } catch (error) {
    console.error(String(error));
    process.exitCode = 1;
  }
}
