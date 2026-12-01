/** Integration checks inside the Extension Development Host (no test framework needed). */
import * as vscode from "vscode";
import * as path from "path";
import * as assert from "assert";
import * as fs from "fs";
import { execFileSync } from "child_process";
import { ripgrepPath, searchText } from "../../searchEverywhere";
import { mergeFile } from "../../vcs/conflicts";

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function until<T>(what: string, fn: () => T | undefined | false, timeout = 8000): Promise<T> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`);
    await sleep(100);
  }
}

export async function run(): Promise<void> {
  const repo = process.env.VSIDEA_TEST_REPO!;
  const file = vscode.Uri.file(path.join(repo, "app.ts"));
  const results: string[] = [];
  const step = async (name: string, fn: () => Promise<void>) => {
    await fn();
    results.push(`✔ ${name}`);
    console.log(`✔ ${name}`);
  };

  const ext = vscode.extensions.all.find((e) => e.packageJSON.name === "vsidea")!;
  const api = (await ext.activate()) as {
    bookmarks: import("../../bookmarks").Bookmarks;
    history: import("../../localHistory").LocalHistory;
    changelists: import("../../vcs/changelists").ChangelistsView;
  };
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo }).toString();

  await step("commands are registered", async () => {
    const all = await vscode.commands.getCommands(true);
    for (const c of ["vsidea.searchEverywhere", "vsidea.recentFiles", "vsidea.merge.resolveConflicts", "vsidea.runAnything", "vsidea.shelve"])
      assert.ok(all.includes(c), c);
  });

  await step("Search Everywhere opens and switches tabs without errors", async () => {
    await vscode.commands.executeCommand("vsidea.searchEverywhere");
    await sleep(300);
    await vscode.commands.executeCommand("vsidea.searchEverywhere.nextTab");
    await sleep(300);
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
  });

  await step("Text search finds VS Code's ripgrep and returns matches", async () => {
    assert.ok(ripgrepPath(), "ripgrep bundled with VS Code was not found");
    const files = async () => vscode.workspace.findFiles("**/*");
    const hits = await searchText("export const", 10, new vscode.CancellationTokenSource().token, files);
    assert.ok(hits.some((h) => h.file.endsWith("other.ts") && h.line === 1), JSON.stringify(hits));
  });

  await step("Resolve Conflicts opens a file in VS Code's merge editor", async () => {
    const root = (await api.changelists.repo())!;
    await mergeFile(root, "app.ts");
    await until("merge editor tab", () =>
      vscode.window.tabGroups.all.some((g) => g.tabs.some((t) => {
        // Git reports real paths (macOS /var → /private/var), so compare those.
        const result = (t.input as { result?: vscode.Uri } | undefined)?.result;
        return !!result && fs.realpathSync(result.fsPath) === fs.realpathSync(file.fsPath);
      })),
    );
    // Resolve it the way a user would after merging, then close the merge editor.
    fs.writeFileSync(file.fsPath, "const a = 1, b = 2;\nfunction f() {\n  return 3;\n}\nconst last = 0;\nconst theirs = true;\n");
    git("add", "app.ts");
    await vscode.commands.executeCommand("workbench.action.revertAndCloseActiveEditor");
    await until("no conflicts", () => !git("diff", "--name-only", "--diff-filter=U").trim());
  });

  await step("auto save saves after the idle delay", async () => {
    await vscode.workspace.getConfiguration("vsidea.autoSave").update("idleSeconds", 1, vscode.ConfigurationTarget.Global);
    const other = await vscode.workspace.openTextDocument(vscode.Uri.file(path.join(repo, "other.ts")));
    const editor = await vscode.window.showTextDocument(other);
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// edited\n"));
    assert.ok(other.isDirty);
    await until("auto saved", () => !other.isDirty, 5000);
  });

  await step("Local History recorded the saved versions", async () => {
    const other = vscode.Uri.file(path.join(repo, "other.ts"));
    // The version before the first save and the saved one (the save event can trail isDirty).
    await until(`2 versions (have ${api.history.versions(other)})`, () => api.history.versions(other) >= 2, 4000);
  });

  await step("bookmarks follow lines inserted above them", async () => {
    const other = vscode.Uri.file(path.join(repo, "other.ts"));
    const editor = await vscode.window.showTextDocument(other);
    editor.selection = new vscode.Selection(1, 0, 1, 0);
    await vscode.commands.executeCommand("vsidea.bookmark.toggle");
    assert.deepEqual(api.bookmarks.linesOf(other), [1]);
    await editor.edit((b) => b.insert(new vscode.Position(0, 0), "// a\n// b\n"));
    await until("bookmark moved", () => api.bookmarks.linesOf(other)[0] === 3);
    // The caret moved down with its line, so toggling again removes that bookmark.
    assert.equal(editor.selection.active.line, 3);
    await vscode.commands.executeCommand("vsidea.bookmark.toggle");
    assert.deepEqual(api.bookmarks.linesOf(other), []);
    await vscode.commands.executeCommand("workbench.action.files.save");
  });

  await step("changelists, shelve and unshelve", async () => {
    git("add", "-A");
    git("commit", "-qm", "merged");
    fs.appendFileSync(path.join(repo, "app.ts"), "// work in progress\n");
    fs.writeFileSync(path.join(repo, "notes.txt"), "todo\n");
    await api.changelists.refresh();
    assert.deepEqual(api.changelists.filesOf("Changes").map((c) => c.rel).sort(), ["app.ts", "notes.txt"]);
    await api.changelists.move(["app.ts", "notes.txt"], "Feature");
    assert.equal(api.changelists.filesOf("Feature").length, 2);
    const root = (await api.changelists.repo())!;
    await api.changelists.shelf.create(root, "wip", api.changelists.filesOf("Feature"));
    assert.equal(git("status", "--porcelain").trim(), "", "working tree reverted");
    const [shelf] = await api.changelists.shelf.all();
    assert.equal(shelf?.name, "wip");
    await api.changelists.shelf.unshelve({ kind: "shelf", shelf: shelf! });
    assert.ok(fs.readFileSync(path.join(repo, "app.ts"), "utf8").endsWith("// work in progress\n"));
    assert.equal(fs.readFileSync(path.join(repo, "notes.txt"), "utf8"), "todo\n");
    assert.equal(api.changelists.filesOf("wip").length, 2, "files return to a list named after the shelf");
    assert.equal((await api.changelists.shelf.all()).length, 0, "applied shelf removed");
  });

  await step("Run Anything and File Structure open without errors", async () => {
    await vscode.commands.executeCommand("vsidea.runAnything");
    await sleep(400);
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
    await vscode.window.showTextDocument(file);
    await vscode.commands.executeCommand("vsidea.fileStructure");
    await sleep(800);
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
  });

  await step("Recent Files popup opens", async () => {
    await vscode.commands.executeCommand("vsidea.recentFiles");
    await sleep(300);
    await vscode.commands.executeCommand("workbench.action.closeQuickOpen");
  });

  console.log(`\n${results.length} integration checks passed`);
}
