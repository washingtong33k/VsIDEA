/**
 * A Terminal button at the far left of the status bar, under the activity bar: IntelliJ keeps
 * its Terminal tool window button in the bottom-left corner. Extensions cannot add buttons to
 * the activity bar's bottom group (Accounts, Manage), so this is the closest spot.
 */
import * as vscode from "vscode";

export class TerminalButton implements vscode.Disposable {
  // A high priority puts it first among the left-aligned items.
  private readonly item = vscode.window.createStatusBarItem("vsidea.terminalButton", vscode.StatusBarAlignment.Left, 10_000);
  private readonly sub: vscode.Disposable;

  constructor() {
    this.item.name = "VsIDEA: Terminal";
    // A label as well as the icon: the icon alone is easy to miss next to the remote indicator.
    this.item.text = "$(terminal) Terminal";
    this.item.tooltip = "Terminal: show or hide (⌃`)";
    this.item.command = "workbench.action.terminal.toggleTerminal";
    this.sub = vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration("vsidea.statusBar.terminalButton")) this.update();
    });
    this.update();
  }

  private update() {
    if (vscode.workspace.getConfiguration("vsidea.statusBar").get<boolean>("terminalButton", true)) this.item.show();
    else this.item.hide();
  }

  dispose() {
    this.sub.dispose();
    this.item.dispose();
  }
}
