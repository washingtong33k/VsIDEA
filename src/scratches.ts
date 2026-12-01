/**
 * Scratch files (IDEA: ⌘⇧N / Ctrl+Alt+Shift+Insert): throwaway files in any language,
 * kept outside the project and shared by all projects, listed in the "Scratches" view.
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";

const RECENT_LANGS = "vsidea.scratches.recentLanguages";

/** Common extensions; anything else is looked up in the installed language contributions. */
const EXT: Record<string, string> = {
  plaintext: "txt", markdown: "md", javascript: "js", typescript: "ts", javascriptreact: "jsx", typescriptreact: "tsx",
  json: "json", jsonc: "jsonc", html: "html", css: "css", scss: "scss", less: "less", python: "py", java: "java",
  kotlin: "kt", go: "go", rust: "rs", ruby: "rb", php: "php", shellscript: "sh", sql: "sql", yaml: "yaml", xml: "xml",
  csharp: "cs", cpp: "cpp", c: "c", swift: "swift", dart: "dart", lua: "lua", r: "r", scala: "scala", groovy: "groovy",
  dockerfile: "Dockerfile", powershell: "ps1", bat: "bat", graphql: "graphql", http: "http", ini: "ini", toml: "toml",
};

function extensionFor(languageId: string): string {
  if (EXT[languageId]) return EXT[languageId]!;
  for (const ext of vscode.extensions.all) {
    const langs = ext.packageJSON?.contributes?.languages;
    if (!Array.isArray(langs)) continue;
    for (const l of langs) if (l?.id === languageId && Array.isArray(l.extensions) && l.extensions[0]) return String(l.extensions[0]).replace(/^\./, "");
  }
  return "txt";
}

export class Scratches implements vscode.TreeDataProvider<vscode.Uri>, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  readonly dir: string;
  private readonly watcher: vscode.FileSystemWatcher;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.dir = path.join(context.globalStorageUri.fsPath, "scratches");
    fs.mkdirSync(this.dir, { recursive: true });
    this.watcher = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(this.dir), "*"));
    this.watcher.onDidCreate(() => this.changed.fire());
    this.watcher.onDidDelete(() => this.changed.fire());
  }

  dispose() {
    this.watcher.dispose();
    this.changed.dispose();
  }

  getTreeItem(uri: vscode.Uri): vscode.TreeItem {
    const item = new vscode.TreeItem(uri, vscode.TreeItemCollapsibleState.None);
    item.command = { command: "vscode.open", title: "Open", arguments: [uri] };
    item.contextValue = "vsidea.scratch";
    const stat = fs.statSync(uri.fsPath, { throwIfNoEntry: false });
    if (stat) item.description = stat.mtime.toLocaleString();
    return item;
  }

  getChildren(): vscode.Uri[] {
    try {
      return fs
        .readdirSync(this.dir)
        .filter((f) => !f.startsWith("."))
        .map((f) => vscode.Uri.file(path.join(this.dir, f)))
        .sort((a, b) => fs.statSync(b.fsPath).mtimeMs - fs.statSync(a.fsPath).mtimeMs);
    } catch {
      return [];
    }
  }

  /** New Scratch File: pick a language (recent first), get scratch_N.<ext> open in an editor. */
  async create() {
    const all = await vscode.languages.getLanguages();
    const recent = this.context.globalState.get<string[]>(RECENT_LANGS, []);
    const active = vscode.window.activeTextEditor?.document.languageId;
    const order = [...new Set([...(active ? [active] : []), ...recent, "plaintext", "markdown", "json", "javascript", "typescript", "python", "sql", "shellscript"])];
    const items: Array<vscode.QuickPickItem & { id?: string }> = [
      { label: "Recent", kind: vscode.QuickPickItemKind.Separator },
      ...order.filter((id) => all.includes(id)).map((id) => ({ label: id, id, description: `.${extensionFor(id)}` })),
      { label: "All languages", kind: vscode.QuickPickItemKind.Separator },
      ...all.filter((id) => !order.includes(id)).sort().map((id) => ({ label: id, id })),
    ];
    const choice = await vscode.window.showQuickPick(items, { title: "New Scratch File", placeHolder: "Language" });
    if (!choice?.id) return;
    await this.context.globalState.update(RECENT_LANGS, [choice.id, ...recent.filter((r) => r !== choice.id)].slice(0, 8));
    const ext = extensionFor(choice.id);
    let n = 1;
    const name = (i: number) => (ext === "Dockerfile" ? `Dockerfile_${i}` : `scratch_${i}.${ext}`);
    while (fs.existsSync(path.join(this.dir, name(n)))) n++;
    const file = path.join(this.dir, name(n));
    fs.writeFileSync(file, "");
    const doc = await vscode.workspace.openTextDocument(file);
    if (doc.languageId !== choice.id) await vscode.languages.setTextDocumentLanguage(doc, choice.id);
    await vscode.window.showTextDocument(doc, { preview: false });
    this.changed.fire();
  }

  async remove(uri?: vscode.Uri) {
    if (!uri) return;
    const ok = await vscode.window.showWarningMessage(`Delete scratch file ${path.basename(uri.fsPath)}?`, { modal: true }, "Delete");
    if (ok !== "Delete") return;
    await vscode.workspace.fs.delete(uri, { useTrash: true });
    this.changed.fire();
  }

  async rename(uri?: vscode.Uri) {
    if (!uri) return;
    const name = await vscode.window.showInputBox({ title: "Rename Scratch File", value: path.basename(uri.fsPath) });
    if (!name || name.includes("/") || name.includes("\\")) return;
    await vscode.workspace.fs.rename(uri, vscode.Uri.file(path.join(this.dir, name)));
    this.changed.fire();
  }

  revealFolder() {
    void vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(this.dir));
  }
}
