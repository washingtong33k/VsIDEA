/**
 * IDEA's "Resolve Conflicts" dialog around VS Code's own merge editor: the conflicted files
 * of the repository, each with Accept Yours / Accept Theirs, Enter to merge it in the native
 * merge editor. Files deleted on one side, or binary, offer to take one version instead.
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import * as gitOps from "./git";

async function repoRoots(hint?: vscode.Uri): Promise<string[]> {
  const candidates = hint ? [hint] : (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri);
  const roots = new Set<string>();
  for (const uri of candidates) {
    try {
      roots.add(await gitOps.repoRoot(uri));
    } catch {
      /* not a repository */
    }
  }
  return [...roots];
}

interface GitApi {
  repositories: Array<{ state: { mergeChanges: Array<{ uri: vscode.Uri }> } }>;
}

const real = (p: string) => {
  try {
    return fs.realpathSync.native(p);
  } catch {
    return p;
  }
};

/**
 * The file's URI as VS Code's Git extension knows it. It names files by the workspace path,
 * which differs from Git's real path behind a symlink (macOS /var → /private/var), and only
 * opens the merge editor for a URI it lists. Waits a few seconds for it to scan the repository.
 */
async function gitUri(file: string): Promise<vscode.Uri> {
  const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>("vscode.git");
  if (!ext) return vscode.Uri.file(file);
  const api = (ext.isActive ? ext.exports : await ext.activate()).getAPI(1);
  const target = real(file);
  for (let i = 0; i < 50; i++) {
    for (const repo of api.repositories)
      for (const c of repo.state.mergeChanges) if (real(c.uri.fsPath) === target) return c.uri;
    await new Promise((r) => setTimeout(r, 100));
  }
  return vscode.Uri.file(file);
}

/** Opens one conflicted file in VS Code's merge editor. */
export async function mergeFile(root: string, rel: string) {
  const [left, right, base] = await Promise.all([gitOps.stage(root, rel, 2), gitOps.stage(root, rel, 3), gitOps.stage(root, rel, 1)]);
  if (left === null || right === null || [left, right, base ?? ""].some((t) => t.includes("\0"))) {
    const why = left === null ? "deleted in Yours" : right === null ? "deleted in Theirs" : "binary";
    const choice = await vscode.window.showWarningMessage(`${rel} is ${why} and cannot be merged line by line.`, { modal: true }, "Accept Yours", "Accept Theirs");
    if (choice) await gitOps.acceptSide(root, rel, choice === "Accept Yours" ? "ours" : "theirs");
    return;
  }
  const uri = await gitUri(path.join(root, rel));
  try {
    await vscode.commands.executeCommand("git.openMergeEditor", uri);
  } catch {
    await vscode.window.showTextDocument(uri);
  }
}

/** VCS › Git › Resolve Conflicts. */
export async function resolveConflicts(hint?: vscode.Uri) {
  const roots = await repoRoots(hint);
  const entries: Array<{ root: string; rel: string }> = [];
  for (const root of roots) for (const rel of await gitOps.conflictedFiles(root)) entries.push({ root, rel });
  if (!entries.length) {
    void vscode.window.showInformationMessage("No conflicts to resolve.");
    return;
  }
  const yours = { iconPath: new vscode.ThemeIcon("arrow-left"), tooltip: "Accept Yours (whole file)" };
  const theirs = { iconPath: new vscode.ThemeIcon("arrow-right"), tooltip: "Accept Theirs (whole file)" };
  const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { root: string; rel: string }>();
  pick.title = `Conflicts (${entries.length})   Enter: Merge…   ← Accept Yours   → Accept Theirs`;
  pick.placeholder = "Choose a file to merge";
  pick.items = entries.map((e) => ({
    ...e,
    label: `$(warning) ${path.posix.basename(e.rel)}`,
    description: path.posix.dirname(e.rel) === "." ? "" : path.posix.dirname(e.rel),
    detail: roots.length > 1 ? e.root : undefined,
    buttons: [yours, theirs],
  }));
  pick.onDidTriggerItemButton(async ({ item, button }) => {
    pick.hide();
    await gitOps.acceptSide(item.root, item.rel, button === yours ? "ours" : "theirs");
    void resolveConflicts(hint);
  });
  pick.onDidAccept(() => {
    const item = pick.activeItems[0];
    pick.hide();
    if (item) void mergeFile(item.root, item.rel);
  });
  pick.onDidHide(() => pick.dispose());
  pick.show();
}
