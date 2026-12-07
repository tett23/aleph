// Telling the writer that this window was reloaded after its webview crashed
// (docs/adr/0187). Every window asks the Rust side once as it starts.

export const CRASH_MESSAGE =
  "画面の処理が止まったので、読み込みなおしました。ページの多いプレビューを開いていた場合は、プレビューを閉じてから開きなおしてください。保存していない変更は、自動保存の時点まで戻っている可能性があります。";

/** Shows one error notice when `crashed` (which forgets the crash as it answers) says this window's webview crashed. */
export const announceCrashRecovery = async (crashed: () => Promise<boolean>, notify: (message: string) => void) => {
  if (await crashed().catch(() => false)) notify(CRASH_MESSAGE);
};
