/**
 * Run Anything (IDEA: Ctrl Ctrl): one popup to run a shell command, a task (npm scripts
 * included) or a launch configuration. Recent commands come first; Enter on free text
 * runs it in the terminal of the current project.
 */
import * as vscode from "vscode";
import { fuzzyScore } from "./fuzzy";

const RECENT_KEY = "vsidea.runAnything.recent";
const TERMINAL_NAME = "Run Anything";

interface Item extends vscode.QuickPickItem {
  run?: () => unknown;
  score?: number;
}

export class RunAnything {
  constructor(private readonly memento: vscode.Memento) {}

  async show() {
    const pick = vscode.window.createQuickPick<Item>();
    pick.title = "Run Anything";
    pick.placeholder = "Type a command to run in the terminal, or pick a task / run configuration";
    pick.busy = true;
    pick.show();

    const [tasks, launches] = await Promise.all([this.taskItems(), Promise.resolve(this.launchItems())]);
    const recent = this.recentItems();
    pick.busy = false;

    const render = () => {
      const q = pick.value.trim();
      const out: Item[] = [];
      if (q) out.push({ label: `$(terminal) Run in terminal: ${q}`, alwaysShow: true, run: () => this.runCommand(q) });
      const filter = (items: Item[]) =>
        q
          ? items
              .map((i) => ({ ...i, score: fuzzyScore(q, i.label.replace(/^\$\([^)]*\)\s*/, "")) ?? undefined }))
              .filter((i) => i.score !== undefined)
              .sort((a, b) => b.score! - a.score!)
          : items;
      const section = (title: string, items: Item[]) => {
        const shown = filter(items);
        if (shown.length) out.push({ label: title, kind: vscode.QuickPickItemKind.Separator }, ...shown.map((i) => ({ ...i, alwaysShow: true })));
      };
      section("Recent", recent);
      section("Run Configurations", launches);
      section("Tasks", tasks);
      pick.items = out;
    };
    render();
    pick.onDidChangeValue(render);
    pick.onDidAccept(() => {
      const item = pick.activeItems[0];
      const q = pick.value.trim();
      pick.hide();
      if (item?.run) void item.run();
      else if (q) void this.runCommand(q);
    });
    pick.onDidHide(() => pick.dispose());
  }

  private recentItems(): Item[] {
    return this.memento.get<string[]>(RECENT_KEY, []).map((cmd) => ({
      label: `$(history) ${cmd}`,
      description: "terminal",
      run: () => this.runCommand(cmd),
    }));
  }

  private async taskItems(): Promise<Item[]> {
    try {
      const tasks = await vscode.tasks.fetchTasks();
      return tasks.map((t) => ({
        label: `$(tools) ${t.name}`,
        description: t.source + (typeof t.scope === "object" && "name" in t.scope ? ` · ${t.scope.name}` : ""),
        run: () => vscode.tasks.executeTask(t),
      }));
    } catch {
      return [];
    }
  }

  private launchItems(): Item[] {
    const out: Item[] = [];
    for (const folder of vscode.workspace.workspaceFolders ?? []) {
      const configs = vscode.workspace.getConfiguration("launch", folder.uri).get<Array<{ name?: string; type?: string }>>("configurations", []);
      for (const c of configs) {
        if (!c.name) continue;
        out.push(
          { label: `$(run) ${c.name}`, description: `Run · ${c.type ?? ""}`, run: () => vscode.debug.startDebugging(folder, c.name!, { noDebug: true }) },
          { label: `$(debug-alt) ${c.name}`, description: `Debug · ${c.type ?? ""}`, run: () => vscode.debug.startDebugging(folder, c.name!) },
        );
      }
    }
    return out;
  }

  private async runCommand(command: string) {
    const recent = [command, ...this.memento.get<string[]>(RECENT_KEY, []).filter((c) => c !== command)].slice(0, 20);
    await this.memento.update(RECENT_KEY, recent);
    const cwd =
      (vscode.window.activeTextEditor && vscode.workspace.getWorkspaceFolder(vscode.window.activeTextEditor.document.uri)?.uri) ??
      vscode.workspace.workspaceFolders?.[0]?.uri;
    let terminal = vscode.window.terminals.find((t) => t.name === TERMINAL_NAME && t.exitStatus === undefined);
    terminal ??= vscode.window.createTerminal({ name: TERMINAL_NAME, cwd });
    terminal.show();
    terminal.sendText(command, true);
  }
}
