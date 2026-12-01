/**
 * IntelliJ-style auto save (Settings › Appearance & Behavior › System Settings):
 * save when the window loses focus ("frame deactivation"), when the IDE has been idle
 * for N seconds, and optionally when switching editors. VS Code's own `files.autoSave`
 * offers only one of these modes at a time; this combines them, and skips untitled
 * files, excluded globs and files open in the merge tool.
 */
import * as vscode from "vscode";
import * as path from "path";
import { matchGlob } from "./glob";

export class AutoSave implements vscode.Disposable {
  private readonly subs: vscode.Disposable[] = [];
  private idleTimer: NodeJS.Timeout | undefined;
  private readonly status = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 0);

  constructor(private readonly skip: (uri: vscode.Uri) => boolean) {
    this.subs.push(
      this.status,
      vscode.window.onDidChangeWindowState((s) => {
        if (!s.focused && this.cfg().get<boolean>("onFrameDeactivation", true)) void this.saveAll("frame deactivation");
      }),
      vscode.window.onDidChangeActiveTextEditor((e) => {
        if (this.cfg().get<boolean>("onEditorSwitch", false)) void this.saveAll("editor switch", e?.document);
        this.activity();
      }),
      vscode.workspace.onDidChangeTextDocument((e) => {
        if (e.contentChanges.length) this.activity();
      }),
      vscode.window.onDidChangeTextEditorSelection(() => this.activity()),
      vscode.workspace.onDidChangeConfiguration((e) => {
        if (e.affectsConfiguration("vsidea.autoSave")) this.activity();
      }),
      // Like IDEA's "Save files before running": tasks and debug sessions see the latest code.
      vscode.debug.onDidStartDebugSession(() => {
        if (this.cfg().get<boolean>("beforeRun", true)) void this.saveAll("debug");
      }),
    );
    this.status.command = "workbench.action.files.saveAll";
  }

  private cfg() {
    return vscode.workspace.getConfiguration("vsidea.autoSave");
  }

  private enabled() {
    return this.cfg().get<boolean>("enabled", true);
  }

  /** Restarts the idle countdown: any typing, caret move or tab switch is activity. */
  private activity() {
    clearTimeout(this.idleTimer);
    const seconds = this.cfg().get<number>("idleSeconds", 15);
    if (!this.enabled() || !seconds || seconds <= 0) return;
    this.idleTimer = setTimeout(() => void this.saveAll("idle"), seconds * 1000);
  }

  private eligible(doc: vscode.TextDocument): boolean {
    if (!doc.isDirty || doc.isUntitled || doc.isClosed) return false;
    if (!["file", "vscode-remote", "vscode-userdata"].includes(doc.uri.scheme)) return false;
    if (this.skip(doc.uri)) return false;
    const exclude = this.cfg().get<string[]>("exclude", []);
    const rel = vscode.workspace.asRelativePath(doc.uri, false);
    return !exclude.some((glob) => matchGlob(glob, rel) || matchGlob(glob, path.basename(doc.uri.fsPath)));
  }

  async saveAll(reason: string, except?: vscode.TextDocument) {
    if (!this.enabled()) return;
    const docs = vscode.workspace.textDocuments.filter((d) => d !== except && this.eligible(d));
    if (!docs.length) return;
    const results = await Promise.allSettled(docs.map((d) => d.save()));
    const saved = results.filter((r) => r.status === "fulfilled" && r.value).length;
    if (saved && this.cfg().get<boolean>("showStatus", true)) {
      this.status.text = `$(save-all) Saved ${saved} file${saved === 1 ? "" : "s"}`;
      this.status.tooltip = `Auto save (${reason})`;
      this.status.show();
      setTimeout(() => this.status.hide(), 2500);
    }
  }

  dispose() {
    clearTimeout(this.idleTimer);
    this.subs.forEach((d) => d.dispose());
  }
}
