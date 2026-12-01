import * as vscode from "vscode";
import { SearchEverywhere, type SeTab } from "./searchEverywhere";
import { RecentFiles } from "./recentFiles";
import { resolveConflicts } from "./vcs/conflicts";
import { AutoSave } from "./autoSave";
import { showFileStructure } from "./fileStructure";
import { RunAnything } from "./runAnything";
import { Scratches } from "./scratches";
import { Bookmarks } from "./bookmarks";
import { LocalHistory } from "./localHistory";
import { ChangelistsView } from "./vcs/changelists";
import { TerminalButton } from "./terminalButton";

export function activate(context: vscode.ExtensionContext) {
  const recent = new RecentFiles(context.workspaceState);
  const search = new SearchEverywhere(recent, context.globalState);
  // Files Git still lists as conflicted are never auto-saved: a half-merged file must not overwrite the conflict.
  const conflicted = new Set<string>();
  const autoSave = new AutoSave((uri) => conflicted.has(uri.toString()));
  context.subscriptions.push(recent, search, autoSave, new TerminalButton());

  const cmd = (id: string, fn: (...args: any[]) => unknown) =>
    context.subscriptions.push(vscode.commands.registerCommand(id, fn));

  // Search Everywhere
  cmd("vsidea.searchEverywhere", (tab?: SeTab) => search.show(tab ?? "all"));
  cmd("vsidea.gotoClass", () => search.show("classes"));
  cmd("vsidea.gotoFile", () => search.show("files"));
  cmd("vsidea.gotoSymbol", () => search.show("symbols"));
  cmd("vsidea.findAction", () => search.show("actions"));
  cmd("vsidea.findText", () => search.show("text"));
  cmd("vsidea.searchEverywhere.nextTab", () => search.cycleTab(1));
  cmd("vsidea.searchEverywhere.previousTab", () => search.cycleTab(-1));
  cmd("vsidea.recentFiles", () => recent.showPopup());
  cmd("vsidea.recentFiles.toggleEdited", () => recent.toggleEditedOnly());

  // Conflicts (merged in VS Code's own merge editor)
  cmd("vsidea.merge.resolveConflicts", (uri?: vscode.Uri) => resolveConflicts(uri instanceof vscode.Uri ? uri : undefined));

  // Auto save
  cmd("vsidea.autoSave.toggle", async () => {
    const cfg = vscode.workspace.getConfiguration("vsidea.autoSave");
    const next = !cfg.get<boolean>("enabled", true);
    await cfg.update("enabled", next, vscode.ConfigurationTarget.Global);
    void vscode.window.setStatusBarMessage(`Auto save ${next ? "on" : "off"}`, 2000);
  });

  // File Structure, Run Anything
  cmd("vsidea.fileStructure", () => showFileStructure());
  const runAnything = new RunAnything(context.globalState);
  cmd("vsidea.runAnything", () => runAnything.show());

  // Scratch files
  const scratches = new Scratches(context);
  context.subscriptions.push(scratches, vscode.window.createTreeView("vsidea.scratches", { treeDataProvider: scratches }));
  cmd("vsidea.scratch.new", () => scratches.create());
  cmd("vsidea.scratch.delete", (uri?: vscode.Uri) => scratches.remove(uri));
  cmd("vsidea.scratch.rename", (uri?: vscode.Uri) => scratches.rename(uri));
  cmd("vsidea.scratch.revealFolder", () => scratches.revealFolder());

  // Bookmarks
  const bookmarks = new Bookmarks(context);
  context.subscriptions.push(bookmarks);
  cmd("vsidea.bookmark.toggle", () => bookmarks.toggle());
  cmd("vsidea.bookmark.toggleMnemonic", () => bookmarks.toggleMnemonic());
  cmd("vsidea.bookmark.show", () => bookmarks.showAll());
  cmd("vsidea.bookmark.goto", (m?: string) => (m ? bookmarks.gotoMnemonic(m) : bookmarks.showAll()));

  // Local History
  const history = new LocalHistory(context);
  context.subscriptions.push(history);
  cmd("vsidea.localHistory.show", (uri?: vscode.Uri) => history.showHistory(uri));
  cmd("vsidea.localHistory.putLabel", () => history.putLabel());
  cmd("vsidea.localHistory.recentChanges", () => history.recentChanges());

  // Changelists and Shelf
  const changelists = new ChangelistsView(context);
  context.subscriptions.push(changelists);
  cmd("vsidea.changelist.new", () => changelists.newList());
  cmd("vsidea.changelist.moveTo", (arg?: unknown, all?: unknown) => changelists.moveTo(arg, all));
  cmd("vsidea.changelist.setActive", (node) => changelists.setActive(node));
  cmd("vsidea.changelist.rename", (node) => changelists.rename(node));
  cmd("vsidea.changelist.delete", (node) => changelists.remove(node));
  cmd("vsidea.changelist.commit", (node) => changelists.commit(node));
  cmd("vsidea.changelist.refresh", () => changelists.refresh());
  cmd("vsidea.shelve", (arg?: unknown, all?: unknown) => changelists.shelve(arg, all));
  cmd("vsidea.shelf.unshelve", (node) => changelists.shelf.unshelve(node));
  cmd("vsidea.shelf.delete", (node) => changelists.shelf.remove(node));
  cmd("vsidea.shelf.showPatch", (node) => changelists.shelf.showPatch(node));

  watchForConflicts(context, conflicted);
  /** Handles for the integration tests. */
  return { bookmarks, history, changelists };
}

/** Like IntelliJ after a merge, pull or rebase: offer to resolve the conflicts when they appear. */
function watchForConflicts(context: vscode.ExtensionContext, conflicted: Set<string>) {
  interface Repo {
    rootUri: vscode.Uri;
    state: { mergeChanges: Array<{ uri: vscode.Uri }>; onDidChange: vscode.Event<void> };
  }
  interface GitApi {
    repositories: Repo[];
    onDidOpenRepository: vscode.Event<Repo>;
  }
  const ext = vscode.extensions.getExtension<{ getAPI(v: 1): GitApi }>("vscode.git");
  if (!ext) return;
  const seen = new Map<string, number>();
  const watch = (repo: Repo) => {
    const key = repo.rootUri.toString();
    // Starts at 0, so conflicts already there when the folder opens are offered too.
    let mine: string[] = [];
    const check = async () => {
      for (const u of mine) conflicted.delete(u);
      mine = repo.state.mergeChanges.map((c) => c.uri.toString());
      for (const u of mine) conflicted.add(u);
      const n = repo.state.mergeChanges.length;
      const before = seen.get(key) ?? 0;
      seen.set(key, n);
      if (n > 0 && before === 0 && vscode.workspace.getConfiguration("vsidea.merge").get<boolean>("offerOnConflict", true)) {
        const choice = await vscode.window.showWarningMessage(`Merge conflicts in ${n} file${n === 1 ? "" : "s"}.`, "Resolve…");
        if (choice) void vscode.commands.executeCommand("vsidea.merge.resolveConflicts", repo.rootUri);
      }
    };
    context.subscriptions.push(repo.state.onDidChange(check));
    void check();
  };
  void Promise.resolve(ext.isActive ? ext.exports : ext.activate()).then((exports) => {
    try {
      const api = exports.getAPI(1);
      api.repositories.forEach(watch);
      context.subscriptions.push(api.onDidOpenRepository(watch));
    } catch {
      /* git extension disabled */
    }
  });
}

export function deactivate() {}
