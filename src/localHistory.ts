/**
 * Local History (IDEA): every saved version of a file, plus versions changed outside the
 * editor (git checkout, generators) and files about to be deleted, kept for N days outside
 * the project. Show History lists the versions with a diff against the current file and can
 * revert; Put Label marks a point in time for the whole project; Recent Changes lists every
 * file with history, deleted ones included, which can be restored.
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import * as crypto from "crypto";
import { matchGlob } from "./glob";

export const HISTORY_SCHEME = "vsidea-history";

interface Entry {
  /** Epoch ms; also the snapshot's file name. */
  t: number;
  kind: "save" | "external" | "deleted" | "before-save";
}

interface FileIndex {
  uri: string;
  entries: Entry[];
}

interface Label {
  t: number;
  label: string;
}

const MAX_BYTES = 1024 * 1024;
const DEFAULT_EXCLUDES = ["**/.git/**", "**/node_modules/**", "**/out/**", "**/dist/**", "**/build/**", "**/.vscode-test/**"];

const ago = (t: number) => {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) return `${s}s ago`;
  if (s < 3600) return `${Math.round(s / 60)} min ago`;
  if (s < 86400) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} d ago`;
};

const KIND_LABEL: Record<Entry["kind"], string> = {
  save: "Saved",
  "before-save": "Before first save",
  external: "External change",
  deleted: "Deleted",
};

export class LocalHistory implements vscode.Disposable, vscode.TextDocumentContentProvider {
  private readonly root: string;
  private readonly subs: vscode.Disposable[] = [];

  constructor(private readonly context: vscode.ExtensionContext) {
    this.root = path.join(context.globalStorageUri.fsPath, "local-history");
    fs.mkdirSync(this.root, { recursive: true });
    const watcher = vscode.workspace.createFileSystemWatcher("**/*", true, false, true);
    this.subs.push(
      watcher,
      vscode.workspace.registerTextDocumentContentProvider(HISTORY_SCHEME, this),
      vscode.workspace.onWillSaveTextDocument((e) => this.beforeSave(e.document)),
      vscode.workspace.onDidSaveTextDocument((d) => this.record(d.uri, d.getText(), "save")),
      vscode.workspace.onWillDeleteFiles((e) => e.waitUntil(this.beforeDelete(e.files))),
      watcher.onDidChange((uri) => this.external(uri)),
    );
    void this.prune();
  }

  dispose() {
    this.subs.forEach((d) => d.dispose());
  }

  private cfg() {
    return vscode.workspace.getConfiguration("vsidea.localHistory");
  }

  private enabled() {
    return this.cfg().get<boolean>("enabled", true);
  }

  private dirOf(uri: vscode.Uri) {
    return path.join(this.root, crypto.createHash("sha1").update(uri.toString()).digest("hex").slice(0, 20));
  }

  private readIndex(dir: string): FileIndex | undefined {
    try {
      return JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
    } catch {
      return undefined;
    }
  }

  private snapshot(dir: string, e: Entry): string | undefined {
    try {
      return fs.readFileSync(path.join(dir, String(e.t)), "utf8");
    } catch {
      return undefined;
    }
  }

  private tracked(uri: vscode.Uri): boolean {
    if (uri.scheme !== "file" || !this.enabled()) return false;
    if (!vscode.workspace.getWorkspaceFolder(uri)) return false;
    const rel = vscode.workspace.asRelativePath(uri, false);
    const globs = [...DEFAULT_EXCLUDES, ...this.cfg().get<string[]>("exclude", [])];
    return !globs.some((g) => matchGlob(g, rel) || matchGlob(g, "x/" + rel));
  }

  /** Stores a version unless it equals the latest one. */
  private record(uri: vscode.Uri, text: string, kind: Entry["kind"]) {
    if (!this.tracked(uri) || Buffer.byteLength(text) > MAX_BYTES || text.includes("\0")) return;
    const dir = this.dirOf(uri);
    const index = this.readIndex(dir) ?? { uri: uri.toString(), entries: [] };
    const last = index.entries.at(-1);
    if (kind !== "deleted" && last && last.kind !== "deleted" && this.snapshot(dir, last) === text) return;
    let t = Date.now();
    if (last && t <= last.t) t = last.t + 1;
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, String(t)), text);
    index.entries.push({ t, kind });
    fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(index));
  }

  /** The version on disk before the first save we see, so the edit can be undone later. */
  private beforeSave(doc: vscode.TextDocument) {
    if (!this.tracked(doc.uri)) return;
    const index = this.readIndex(this.dirOf(doc.uri));
    if (index?.entries.length) return;
    try {
      this.record(doc.uri, fs.readFileSync(doc.uri.fsPath, "utf8"), "before-save");
    } catch {
      /* new file */
    }
  }

  private external(uri: vscode.Uri) {
    if (!this.tracked(uri)) return;
    // Our own saves also fire the watcher; record() skips content equal to the last version.
    if (vscode.workspace.textDocuments.some((d) => d.uri.toString() === uri.toString() && d.isDirty)) return;
    try {
      const stat = fs.statSync(uri.fsPath);
      if (!stat.isFile() || stat.size > MAX_BYTES) return;
      this.record(uri, fs.readFileSync(uri.fsPath, "utf8"), "external");
    } catch {
      /* gone */
    }
  }

  private async beforeDelete(files: readonly vscode.Uri[]) {
    const walk = (p: string, out: string[]) => {
      if (out.length > 500) return;
      const st = fs.statSync(p, { throwIfNoEntry: false });
      if (!st) return;
      if (st.isFile()) out.push(p);
      else if (st.isDirectory()) for (const c of fs.readdirSync(p)) walk(path.join(p, c), out);
    };
    for (const uri of files) {
      const paths: string[] = [];
      walk(uri.fsPath, paths);
      for (const p of paths) {
        const u = vscode.Uri.file(p);
        if (!this.tracked(u)) continue;
        try {
          if (fs.statSync(p).size <= MAX_BYTES) this.record(u, fs.readFileSync(p, "utf8"), "deleted");
        } catch {
          /* unreadable */
        }
      }
    }
  }

  private async prune() {
    const days = this.cfg().get<number>("keepDays", 5);
    const cutoff = Date.now() - days * 86400_000;
    for (const name of fs.readdirSync(this.root)) {
      const dir = path.join(this.root, name);
      const index = this.readIndex(dir);
      if (!index) continue;
      // Keep the newest version of every file whatever its age, as a baseline.
      const keep = index.entries.filter((e, i) => e.t >= cutoff || i === index.entries.length - 1);
      for (const e of index.entries) if (!keep.includes(e)) fs.rmSync(path.join(dir, String(e.t)), { force: true });
      if (keep.length !== index.entries.length) fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify({ ...index, entries: keep }));
    }
    const labels = this.labels().filter((l) => l.t >= cutoff);
    await this.context.workspaceState.update("vsidea.localHistory.labels", labels);
  }

  provideTextDocumentContent(uri: vscode.Uri): string {
    const q = new URLSearchParams(uri.query);
    return this.snapshot(path.join(this.root, q.get("dir") ?? ""), { t: Number(q.get("t")), kind: "save" }) ?? "";
  }

  private snapshotUri(file: vscode.Uri, dir: string, e: Entry) {
    const name = path.basename(file.fsPath);
    const stamp = new Date(e.t).toLocaleString();
    return vscode.Uri.from({ scheme: HISTORY_SCHEME, path: `/${stamp}/${name}`, query: `dir=${path.basename(dir)}&t=${e.t}` });
  }

  private labels(): Label[] {
    return this.context.workspaceState.get<Label[]>("vsidea.localHistory.labels", []);
  }

  /** Number of recorded versions of a file. */
  versions(uri: vscode.Uri): number {
    return this.readIndex(this.dirOf(uri))?.entries.length ?? 0;
  }

  async putLabel() {
    const label = await vscode.window.showInputBox({ title: "Local History: Put Label", placeHolder: "e.g. before refactoring" });
    if (!label) return;
    // Labels mark the state of every open file too, so the history has a version at that point.
    for (const d of vscode.workspace.textDocuments) if (!d.isUntitled) this.record(d.uri, d.getText(), "save");
    await this.context.workspaceState.update("vsidea.localHistory.labels", [...this.labels(), { t: Date.now(), label }]);
    void vscode.window.setStatusBarMessage(`$(tag) Label "${label}" added to Local History`, 3000);
  }

  /** Show History for the current (or given) file. */
  async showHistory(arg?: vscode.Uri) {
    const file = arg instanceof vscode.Uri ? arg : vscode.window.activeTextEditor?.document.uri;
    if (!file) return;
    const dir = this.dirOf(file);
    const index = this.readIndex(dir);
    if (!index?.entries.length) {
      void vscode.window.showInformationMessage(`No local history for ${path.basename(file.fsPath)} yet. It is recorded on every save.`);
      return;
    }
    const revert = { iconPath: new vscode.ThemeIcon("discard"), tooltip: "Revert to this version" };
    type Item = vscode.QuickPickItem & { e?: Entry };
    const items: Item[] = [];
    const labels = [...this.labels()].sort((a, b) => b.t - a.t);
    const entries = [...index.entries].reverse();
    let li = 0;
    for (const e of entries) {
      while (li < labels.length && labels[li]!.t > e.t) {
        items.push({ label: `$(tag) ${labels[li]!.label}`, kind: vscode.QuickPickItemKind.Separator });
        li++;
      }
      const d = new Date(e.t);
      items.push({
        e,
        label: `$(history) ${d.toLocaleDateString()} ${d.toLocaleTimeString()}`,
        description: `${ago(e.t)} · ${KIND_LABEL[e.kind]}`,
        buttons: [revert],
      });
    }
    const pick = vscode.window.createQuickPick<Item>();
    pick.title = `Local History — ${vscode.workspace.asRelativePath(file)}`;
    pick.placeholder = "Enter: compare with the current version · button: revert";
    pick.items = items;
    pick.onDidTriggerItemButton(async ({ item }) => {
      pick.hide();
      if (item.e) await this.revert(file, dir, item.e);
    });
    pick.onDidAccept(() => {
      const item = pick.activeItems[0];
      pick.hide();
      if (!item?.e) return;
      const exists = fs.existsSync(file.fsPath);
      const left = this.snapshotUri(file, dir, item.e);
      if (!exists) void vscode.window.showTextDocument(left);
      else
        void vscode.commands.executeCommand(
          "vscode.diff",
          left,
          file,
          `${path.basename(file.fsPath)} (${new Date(item.e.t).toLocaleString()}) ↔ Current`,
        );
    });
    pick.onDidHide(() => pick.dispose());
    pick.show();
  }

  private async revert(file: vscode.Uri, dir: string, e: Entry) {
    const text = this.snapshot(dir, e);
    if (text === undefined) return;
    if (!fs.existsSync(file.fsPath)) {
      await vscode.workspace.fs.writeFile(file, Buffer.from(text));
      await vscode.window.showTextDocument(file);
      return;
    }
    const doc = await vscode.workspace.openTextDocument(file);
    // Record the current state first, so the revert itself can be undone from the history.
    this.record(file, doc.getText(), "save");
    const we = new vscode.WorkspaceEdit();
    we.replace(file, new vscode.Range(0, 0, doc.lineCount, 0), text);
    await vscode.workspace.applyEdit(we);
    await vscode.window.showTextDocument(doc);
    void vscode.window.setStatusBarMessage(`Reverted to ${new Date(e.t).toLocaleString()} (not saved yet)`, 4000);
  }

  /** Recent Changes: every file of this workspace with history, newest first; deleted ones can be restored. */
  async recentChanges() {
    const folders = (vscode.workspace.workspaceFolders ?? []).map((f) => f.uri.toString());
    const rows: Array<{ uri: vscode.Uri; last: Entry; dir: string }> = [];
    for (const name of fs.readdirSync(this.root)) {
      const dir = path.join(this.root, name);
      const index = this.readIndex(dir);
      const last = index?.entries.at(-1);
      if (!index || !last || !folders.some((f) => index.uri.startsWith(f))) continue;
      rows.push({ uri: vscode.Uri.parse(index.uri), last, dir });
    }
    rows.sort((a, b) => b.last.t - a.last.t);
    if (!rows.length) {
      void vscode.window.showInformationMessage("No local history in this workspace yet.");
      return;
    }
    const choice = await vscode.window.showQuickPick(
      rows.slice(0, 200).map((r) => {
        const deleted = !fs.existsSync(r.uri.fsPath);
        return {
          r,
          label: `${deleted ? "$(trash)" : "$(file)"} ${path.basename(r.uri.fsPath)}`,
          description: `${vscode.workspace.asRelativePath(r.uri)} · ${ago(r.last.t)}${deleted ? " · deleted — Enter to see versions and restore" : ""}`,
        };
      }),
      { title: "Local History: Recent Changes", matchOnDescription: true },
    );
    if (choice) await this.showHistory(choice.r.uri);
  }
}
