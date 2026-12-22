// Runs a fake tool written as a shell script without an extension, for the tests of scripts/*.sh.
import { execFileSync } from "node:child_process";

/**
 * The standard output of `path`, started by sh as a command of its own. Windows cannot start a
 * file by its #! line, but the sh of Git can; everywhere, sh still refuses a file that is missing
 * or not executable. That sh takes a name without "/" as one to look for in PATH.
 */
export const runExecutable = (path: string, ...args: string[]) => {
  const command = process.platform === "win32" ? path.replaceAll("\\", "/") : path;
  return execFileSync("sh", ["-c", '"$0" "$@"', command, ...args], { encoding: "utf8" });
};
