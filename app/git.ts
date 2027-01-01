// Decisions shared by the Git features.
export const ymd = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

export const autosaveMessage = (d: Date) => `Autosave ${ymd(d)}`;

/** Once a day per workspace, when there are changes and the setting is on. */
export const shouldAutoCommit = (o: { today: string; last: string | undefined; changed: boolean; enabled: boolean }) =>
  o.enabled && o.changed && o.last !== o.today;

/**
 * The warning for nested repositories left out of a commit (docs/adr/0185): none when nothing
 * was skipped, timed for a commit by hand, into the history only for an automatic one.
 */
export const nestedRepositoryNotice = (skipped: readonly string[], automatic: boolean) => {
  if (!skipped.length) return null;
  const first = skipped[0].replace(/\/+$/, "");
  const subject = skipped.length === 1 ? `${first} ` : `${first} など ${skipped.length} 件のフォルダ`;
  return {
    level: "warning" as const,
    silent: automatic,
    message: `warning[A02063]: ${subject}は中に別の Git のリポジトリがあるので、コミットに含めませんでした。含めるには、そのフォルダの .git を外すか、サブモジュールとして登録してください。`,
  };
};
