/**
 * Recent files per workspace (IDEA keeps them per project), and the Recent Files popup
 * (⌘E / Ctrl+E): the previous file is preselected, so ⌘E Enter flips between two files.
 */
import * as vscode from "vscode";
import * as path from "path";

const KEY = "vsidea.recentFiles";
const MAX = 50;

export class RecentFiles implements vscode.Disposable {
  private readonly subs: vscode.Disposable[] = [];
  /** Files changed in this session (for "Recently Edited"). */
  private readonly edited = new Set<string>();
  private visible: { pick: vscode.QuickPick<vscode.QuickPickItem>; editedOnly: boolean } | undefined;

  constructor(private readonly state: vscode.Memento) {
    this.subs.push(
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (e && (e.document.uri.scheme === "file" || e.document.uri.scheme === "vscode-remote")) void this.touch(e.document.uri);
      }),
      vscode.workspace.onDidDeleteFiles((e) => void this.forget(e.files)),
      vscode.workspace.onDidRenameFiles((e) => void this.rename(e.files)),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length && e.document.uri.scheme === "file") this.edited.add(e.document.uri.toString());
      }),
    );
    const active = vscode.window.activeTextEditor?.document.uri;
    if (active?.scheme === "file") void this.touch(active);
  }

  list(): vscode.Uri[] {
    return this.state.get<string[]>(KEY, []).map((s) => vscode.Uri.parse(s));
  }

  private async save(uris: string[]) {
    await this.state.update(KEY, uris.slice(0, MAX));
  }

  private async touch(uri: vscode.Uri) {
    const s = uri.toString();
    await this.save([s, ...this.state.get<string[]>(KEY, []).filter((x) => x !== s)]);
  }

  private async forget(uris: readonly vscode.Uri[]) {
    const gone = new Set(uris.map((u) => u.toString()));
    await this.save(this.state.get<string[]>(KEY, []).filter((x) => ![...gone].some((g) => x === g || x.startsWith(g + "/"))));
  }

  private async rename(files: ReadonlyArray<{ oldUri: vscode.Uri; newUri: vscode.Uri }>) {
    let list = this.state.get<string[]>(KEY, []);
    for (const { oldUri, newUri } of files) {
      const o = oldUri.toString();
      const n = newUri.toString();
      list = list.map((x) => (x === o ? n : x.startsWith(o + "/") ? n + x.slice(o.length) : x));
    }
    await this.save(list);
  }

  async showPopup(editedOnly = false) {
    const openDirty = new Set(vscode.workspace.textDocuments.filter((d) => d.isDirty).map((d) => d.uri.toString()));
    let uris = this.list();
    if (editedOnly) uris = uris.filter((u) => openDirty.has(u.toString()) || this.edited.has(u.toString()));
    const items = uris.map((uri) => {
      const rel = vscode.workspace.asRelativePath(uri, true);
      return {
        uri,
        label: `$(file) ${path.basename(uri.fsPath)}`,
        description: path.dirname(rel) === "." ? "" : path.dirname(rel),
        detail: undefined as string | undefined,
      };
    });
    const pick = vscode.window.createQuickPick<(typeof items)[number]>();
    pick.title = editedOnly ? "Recently Edited Files   (⌘E again: all recent)" : "Recent Files   (⌘E again: only edited)";
    pick.placeholder = "Type to filter";
    pick.items = items;
    // The current file is first; preselect the previous one, as IDEA does.
    if (items.length > 1 && items[0]!.uri.toString() === vscode.window.activeTextEditor?.document.uri.toString())
      pick.activeItems = [items[1]!];
    this.visible = { pick, editedOnly };
    pick.onDidAccept(() => {
      const item = pick.activeItems[0];
      pick.hide();
      if (item) void vscode.window.showTextDocument(item.uri, { preview: false });
    });
    pick.onDidHide(() => {
      pick.dispose();
      if (this.visible?.pick === pick) this.visible = undefined;
      void vscode.commands.executeCommand("setContext", "vsidea.recentFilesVisible", false);
    });
    void vscode.commands.executeCommand("setContext", "vsidea.recentFilesVisible", true);
    pick.show();
  }

  /** ⌘E pressed while the popup is open toggles "show edited only" (IDEA's Recent Files). */
  async toggleEditedOnly() {
    if (!this.visible) return this.showPopup();
    const editedOnly = !this.visible.editedOnly;
    this.visible.pick.hide();
    await this.showPopup(editedOnly);
  }

  dispose() {
    this.subs.forEach((d) => d.dispose());
  }
}
