/**
 * Bookmarks with mnemonics (IDEA): F3 toggles a bookmark, ⌥F3 / Ctrl+F11 picks a mnemonic
 * (0-9, A-Z), Ctrl+<digit> jumps to a numbered one, ⌘F3 / Shift+F11 lists them all.
 * They follow edits (lines inserted or removed above them) and are kept per workspace.
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";

interface Bookmark {
  uri: string;
  line: number;
  mnemonic?: string;
  description?: string;
}

const KEY = "vsidea.bookmarks";
const MNEMONICS = [..."1234567890ABCDEFGHIJKLMNOPQRSTUVWXYZ"];

/** IDEA's bookmark glyph: a ribbon, or a rounded badge with the mnemonic. */
function svg(mnemonic?: string): string {
  if (!mnemonic)
    return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><path d="M4 2.5h8v11l-4-3-4 3z" fill="#3574F0" stroke="#3574F0" stroke-linejoin="round"/></svg>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 16 16"><rect x="1.5" y="1.5" width="13" height="13" rx="3" fill="#3574F0"/><text x="8" y="11.6" font-family="-apple-system,Segoe UI,sans-serif" font-size="10" font-weight="600" fill="#fff" text-anchor="middle">${mnemonic}</text></svg>`;
}

export class Bookmarks implements vscode.Disposable {
  private list: Bookmark[];
  private readonly types = new Map<string, vscode.TextEditorDecorationType>();
  private readonly subs: vscode.Disposable[] = [];
  private readonly iconDir: string;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.list = context.workspaceState.get<Bookmark[]>(KEY, []);
    this.iconDir = path.join(context.globalStorageUri.fsPath, "bookmark-icons");
    fs.mkdirSync(this.iconDir, { recursive: true });
    this.subs.push(
      vscode.window.onDidChangeVisibleTextEditors(() => this.decorate()),
      vscode.workspace.onDidChangeTextDocument((e) => this.follow(e)),
      vscode.workspace.onDidRenameFiles((e) => {
        for (const { oldUri, newUri } of e.files)
          for (const b of this.list) if (b.uri === oldUri.toString()) b.uri = newUri.toString();
        void this.save();
      }),
    );
    this.decorate();
  }

  dispose() {
    this.subs.forEach((d) => d.dispose());
    this.types.forEach((t) => t.dispose());
  }

  private type(mnemonic?: string): vscode.TextEditorDecorationType {
    const key = mnemonic ?? "";
    let t = this.types.get(key);
    if (!t) {
      const file = path.join(this.iconDir, `bookmark${mnemonic ? "_" + mnemonic : ""}.svg`);
      fs.writeFileSync(file, svg(mnemonic));
      t = vscode.window.createTextEditorDecorationType({
        gutterIconPath: vscode.Uri.file(file),
        gutterIconSize: "contain",
        overviewRulerColor: "#3574F0",
        overviewRulerLane: vscode.OverviewRulerLane.Left,
      });
      this.types.set(key, t);
    }
    return t;
  }

  private async save() {
    await this.context.workspaceState.update(KEY, this.list);
    this.decorate();
  }

  private decorate() {
    for (const editor of vscode.window.visibleTextEditors) {
      const uri = editor.document.uri.toString();
      const mine = this.list.filter((b) => b.uri === uri);
      const byType = new Map<string, vscode.Range[]>();
      for (const key of this.types.keys()) byType.set(key, []);
      for (const b of mine) {
        this.type(b.mnemonic);
        const ranges = byType.get(b.mnemonic ?? "") ?? [];
        ranges.push(new vscode.Range(b.line, 0, b.line, 0));
        byType.set(b.mnemonic ?? "", ranges);
      }
      for (const [key, ranges] of byType) editor.setDecorations(this.type(key || undefined), ranges);
    }
  }

  /** Keeps bookmarks on their lines when lines are inserted or removed above them. */
  private follow(e: vscode.TextDocumentChangeEvent) {
    const uri = e.document.uri.toString();
    const mine = this.list.filter((b) => b.uri === uri);
    if (!mine.length || !e.contentChanges.length) return;
    const changes = [...e.contentChanges].sort((a, b) => b.range.start.compareTo(a.range.start));
    for (const c of changes) {
      const s = c.range.start.line;
      const end = c.range.end.line;
      const added = c.text.split("\n").length - 1;
      const delta = added - (end - s);
      if (!delta) continue;
      for (const b of mine) {
        if (b.line > end || (b.line === s && c.range.start.character === 0 && c.text.endsWith("\n") && end === s)) b.line += delta;
        else if (b.line > s) b.line = Math.min(b.line, s + added);
      }
    }
    // Two bookmarks on one line after a deletion: keep the one with a mnemonic.
    const seen = new Map<string, Bookmark>();
    this.list = this.list.filter((b) => {
      const k = `${b.uri}:${b.line}`;
      const prev = seen.get(k);
      if (!prev) return seen.set(k, b), true;
      if (!prev.mnemonic && b.mnemonic) prev.mnemonic = b.mnemonic;
      return false;
    });
    void this.save();
  }

  private at(editor: vscode.TextEditor) {
    const uri = editor.document.uri.toString();
    const line = editor.selection.active.line;
    return { uri, line, existing: this.list.find((b) => b.uri === uri && b.line === line) };
  }

  /** Lines with a bookmark in a file (for tests and tooling). */
  linesOf(uri: vscode.Uri): number[] {
    return this.list.filter((b) => b.uri === uri.toString()).map((b) => b.line).sort((a, b) => a - b);
  }

  /** F3 */
  async toggle() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const { uri, line, existing } = this.at(editor);
    if (existing) this.list = this.list.filter((b) => b !== existing);
    else this.list.push({ uri, line });
    await this.save();
  }

  /** ⌥F3 / Ctrl+F11 */
  async toggleMnemonic() {
    const editor = vscode.window.activeTextEditor;
    if (!editor) return;
    const { uri, line, existing } = this.at(editor);
    const used = new Map(this.list.filter((b) => b.mnemonic).map((b) => [b.mnemonic!, b]));
    const items: Array<vscode.QuickPickItem & { m?: string; remove?: boolean }> = [];
    if (existing) items.push({ label: "$(trash) Remove bookmark", remove: true });
    for (const m of MNEMONICS) {
      const other = used.get(m);
      items.push({
        label: m,
        m,
        description: other ? `in use: ${path.basename(vscode.Uri.parse(other.uri).fsPath)}:${other.line + 1} (will move here)` : undefined,
        picked: existing?.mnemonic === m,
      });
    }
    const choice = await vscode.window.showQuickPick(items, {
      title: `Bookmark with Mnemonic — line ${line + 1}`,
      placeHolder: "Type a digit or letter",
    });
    if (!choice) return;
    this.list = this.list.filter((b) => b !== existing && (!choice.m || b.mnemonic !== choice.m));
    if (!choice.remove) this.list.push({ uri, line, mnemonic: choice.m, description: existing?.description });
    await this.save();
  }

  /** Ctrl+<digit> */
  async gotoMnemonic(m: string) {
    const b = this.list.find((x) => x.mnemonic === String(m).toUpperCase());
    if (!b) {
      void vscode.window.setStatusBarMessage(`No bookmark ${m}`, 2000);
      return;
    }
    await this.open(b);
  }

  private async open(b: Bookmark) {
    const pos = new vscode.Position(b.line, 0);
    await vscode.window.showTextDocument(vscode.Uri.parse(b.uri), { selection: new vscode.Range(pos, pos), preview: false });
  }

  /** ⌘F3 / Shift+F11: every bookmark, with its line; Enter jumps, buttons describe or delete. */
  async showAll() {
    if (!this.list.length) {
      void vscode.window.showInformationMessage("No bookmarks. Toggle one with F3 (or VSIDEA: Toggle Bookmark).");
      return;
    }
    const describe = { iconPath: new vscode.ThemeIcon("edit"), tooltip: "Edit description" };
    const remove = { iconPath: new vscode.ThemeIcon("trash"), tooltip: "Delete bookmark" };
    const pick = vscode.window.createQuickPick<vscode.QuickPickItem & { b: Bookmark }>();
    const render = async () => {
      const sorted = [...this.list].sort((a, b) => (a.mnemonic ?? "~").localeCompare(b.mnemonic ?? "~") || a.uri.localeCompare(b.uri) || a.line - b.line);
      pick.items = await Promise.all(
        sorted.map(async (b) => {
          const uri = vscode.Uri.parse(b.uri);
          let text = "";
          try {
            text = (await vscode.workspace.openTextDocument(uri)).lineAt(b.line).text.trim();
          } catch {
            /* file gone */
          }
          return {
            b,
            label: `${b.mnemonic ? `[${b.mnemonic}] ` : "$(bookmark) "}${b.description || text || "(empty line)"}`,
            description: `${vscode.workspace.asRelativePath(uri)}:${b.line + 1}`,
            buttons: [describe, remove],
          };
        }),
      );
    };
    pick.title = "Bookmarks";
    pick.matchOnDescription = true;
    await render();
    pick.onDidTriggerItemButton(async ({ item, button }) => {
      if (button === remove) this.list = this.list.filter((b) => b !== item.b);
      else {
        const d = await vscode.window.showInputBox({ title: "Bookmark description", value: item.b.description ?? "" });
        if (d !== undefined) item.b.description = d || undefined;
        pick.show();
      }
      await this.save();
      await render();
    });
    pick.onDidAccept(() => {
      const item = pick.activeItems[0];
      pick.hide();
      if (item) void this.open(item.b);
    });
    pick.onDidHide(() => pick.dispose());
    pick.show();
  }
}
