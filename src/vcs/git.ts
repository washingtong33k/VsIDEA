/** The few Git plumbing calls VSIDEA needs, through the `git` binary. */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { execFile } from "child_process";

function gitBinary(): string {
  const configured = vscode.workspace.getConfiguration("git").get<string | string[]>("path");
  if (typeof configured === "string" && configured) return configured;
  if (Array.isArray(configured) && configured[0]) return configured[0];
  return "git";
}

export function git(args: string[], cwd: string, binary = false): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      gitBinary(),
      args,
      { cwd, maxBuffer: 256 * 1024 * 1024, encoding: binary ? "latin1" : "utf8" },
      (err, stdout, stderr) => (err ? reject(new Error(stderr || err.message)) : resolve(stdout)),
    );
  });
}

export async function repoRoot(file: vscode.Uri): Promise<string> {
  const dir = fs.statSync(file.fsPath, { throwIfNoEntry: false })?.isDirectory() ? file.fsPath : path.dirname(file.fsPath);
  return (await git(["rev-parse", "--show-toplevel"], dir)).trim();
}

/** Repository-relative path with forward slashes, as Git wants it. */
export function relPath(root: string, file: vscode.Uri): string {
  // Compare real paths: Git reports the resolved root (macOS /var → /private/var, symlinked folders).
  const real = (p: string) => {
    try {
      return fs.realpathSync.native(p);
    } catch {
      return p;
    }
  };
  return path.relative(real(root), real(file.fsPath)).split(path.sep).join("/");
}

/** Files with unresolved conflicts in the repository. */
export async function conflictedFiles(root: string): Promise<string[]> {
  const out = await git(["diff", "--name-only", "--diff-filter=U", "-z"], root);
  return [...new Set(out.split("\0").filter(Boolean))];
}

/** A conflict stage of a file: 1 = base, 2 = ours (yours), 3 = theirs. `null` when absent. */
export async function stage(root: string, rel: string, n: 1 | 2 | 3): Promise<string | null> {
  try {
    return await git(["show", `:${n}:${rel}`], root);
  } catch {
    return null;
  }
}

/** IDEA's "Accept Yours" / "Accept Theirs" in the conflicts dialog. */
export async function acceptSide(root: string, rel: string, side: "ours" | "theirs") {
  const n = side === "ours" ? 2 : 3;
  if ((await stage(root, rel, n)) === null) {
    // That side deleted the file.
    await git(["rm", "--quiet", "--", rel], root);
    return;
  }
  await git(["checkout", `--${side}`, "--", rel], root);
  await git(["add", "--", rel], root);
}
