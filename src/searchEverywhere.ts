/**
 * Search Everywhere (Shift-Shift), after OpenIDEA's `features/search/everywhere`:
 * tabs All / Classes / Files / Symbols / Actions / Text, recent files and actions on an
 * empty query, `File.ts:42` jumps to a line, Tab / Shift+Tab switch tabs.
 */
import * as vscode from "vscode";
import * as fs from "fs";
import * as path from "path";
import { spawn, type ChildProcess } from "child_process";
import { fuzzyScore, splitLineSuffix } from "./fuzzy";
import { RecentFiles } from "./recentFiles";

export type SeTab = "all" | "classes" | "files" | "symbols" | "actions" | "text";

const TABS: ReadonlyArray<{ id: SeTab; label: string; icon: string }> = [
  { id: "all", label: "All", icon: "search" },
  { id: "classes", label: "Classes", icon: "symbol-class" },
  { id: "files", label: "Files", icon: "file" },
  { id: "symbols", label: "Symbols", icon: "symbol-method" },
  { id: "actions", label: "Actions", icon: "run" },
  { id: "text", label: "Text", icon: "whole-word" },
];

const ALL_TAB_LIMIT = 8;
const TAB_LIMIT = 60;
const CONTEXT_KEY = "vsidea.searchEverywhereVisible";

interface SeItem extends vscode.QuickPickItem {
  run?: () => unknown;
}

const separator = (label: string): SeItem => ({ label, kind: vscode.QuickPickItemKind.Separator });

const CLASS_KINDS = new Set([
  vscode.SymbolKind.Class,
  vscode.SymbolKind.Interface,
  vscode.SymbolKind.Struct,
  vscode.SymbolKind.Enum,
]);

function symbolIcon(kind: vscode.SymbolKind): string {
  const name = vscode.SymbolKind[kind] ?? "misc";
  const map: Record<string, string> = { TypeParameter: "type-parameter", EnumMember: "enum-member" };
  return `symbol-${map[name] ?? name.toLowerCase()}`;
}

// ---------------------------------------------------------------------------------------
// Files

class FileIndex implements vscode.Disposable {
  private files: vscode.Uri[] | undefined;
  private loading: Promise<vscode.Uri[]> | undefined;
  private readonly watcher = vscode.workspace.createFileSystemWatcher("**/*", false, true, false);
  private readonly subs: vscode.Disposable[] = [];

  constructor() {
    this.subs.push(
      this.watcher,
      this.watcher.onDidCreate(() => this.invalidate()),
      this.watcher.onDidDelete(() => this.invalidate()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => this.invalidate()),
    );
  }

  private invalidate() {
    this.files = undefined;
    this.loading = undefined;
  }

  async all(): Promise<vscode.Uri[]> {
    if (this.files) return this.files;
    this.loading ??= (async () => {
      const exclude = excludeGlob();
      const files = await vscode.workspace.findFiles("**/*", exclude, 100_000);
      this.files = files;
      return files;
    })();
    return this.loading;
  }

  dispose() {
    this.subs.forEach((d) => d.dispose());
  }
}

function excludedGlobs(): string[] {
  const out: string[] = [];
  for (const key of ["files.exclude", "search.exclude"]) {
    const cfg = vscode.workspace.getConfiguration().get<Record<string, unknown>>(key) ?? {};
    for (const [glob, on] of Object.entries(cfg)) if (on === true) out.push(glob);
  }
  return [...new Set(out)];
}

function excludeGlob(): string | undefined {
  const globs = excludedGlobs();
  return globs.length ? `{${globs.join(",")}}` : undefined;
}

// ---------------------------------------------------------------------------------------
// Actions (commands)

interface ActionEntry {
  id: string;
  title: string;
  category?: string;
}

/** Core workbench commands have no manifest to read titles from; the most used ones. */
const CORE_ACTIONS: ActionEntry[] = [
  ["workbench.action.files.save", "Save"],
  ["workbench.action.files.saveAll", "Save All"],
  ["workbench.action.files.newUntitledFile", "New File"],
  ["workbench.action.closeActiveEditor", "Close Editor"],
  ["workbench.action.closeAllEditors", "Close All Editors"],
  ["workbench.action.closeOtherEditors", "Close Other Editors"],
  ["workbench.action.reopenClosedEditor", "Reopen Closed Editor"],
  ["workbench.action.splitEditor", "Split Editor Right"],
  ["workbench.action.splitEditorDown", "Split Editor Down"],
  ["workbench.action.toggleSidebarVisibility", "Toggle Primary Side Bar"],
  ["workbench.action.togglePanel", "Toggle Panel"],
  ["workbench.action.toggleZenMode", "Toggle Zen Mode (Distraction Free)"],
  ["workbench.action.toggleFullScreen", "Toggle Full Screen"],
  ["workbench.action.zoomIn", "Zoom In"],
  ["workbench.action.zoomOut", "Zoom Out"],
  ["workbench.action.openSettings", "Settings"],
  ["workbench.action.openGlobalKeybindings", "Keymap (Keyboard Shortcuts)"],
  ["workbench.action.selectTheme", "Theme"],
  ["workbench.action.reloadWindow", "Reload Window"],
  ["workbench.action.newWindow", "New Window"],
  ["workbench.action.openRecent", "Open Recent Project"],
  ["workbench.action.terminal.new", "New Terminal"],
  ["workbench.action.terminal.toggleTerminal", "Terminal"],
  ["workbench.action.tasks.runTask", "Run Task"],
  ["workbench.action.debug.start", "Debug"],
  ["workbench.action.debug.run", "Run Without Debugging"],
  ["workbench.action.navigateBack", "Back"],
  ["workbench.action.navigateForward", "Forward"],
  ["workbench.action.gotoLine", "Go to Line"],
  ["workbench.action.gotoSymbol", "File Structure (Go to Symbol in Editor)"],
  ["workbench.action.showAllSymbols", "Go to Symbol in Workspace"],
  ["workbench.action.findInFiles", "Find in Files"],
  ["workbench.action.replaceInFiles", "Replace in Files"],
  ["workbench.view.explorer", "Project (Explorer)"],
  ["workbench.view.scm", "Commit (Source Control)"],
  ["workbench.view.extensions", "Plugins (Extensions)"],
  ["workbench.view.debug", "Run and Debug"],
  ["workbench.actions.view.problems", "Problems"],
  ["editor.action.formatDocument", "Reformat Code"],
  ["editor.action.organizeImports", "Optimize Imports"],
  ["editor.action.rename", "Rename"],
  ["editor.action.quickFix", "Show Context Actions (Quick Fix)"],
  ["editor.action.revealDefinition", "Go to Declaration"],
  ["editor.action.goToImplementation", "Go to Implementation"],
  ["editor.action.goToReferences", "Find Usages"],
  ["editor.action.commentLine", "Comment with Line Comment"],
  ["editor.action.blockComment", "Comment with Block Comment"],
  ["editor.action.copyLinesDownAction", "Duplicate Line"],
  ["editor.action.deleteLines", "Delete Line"],
  ["editor.action.moveLinesUpAction", "Move Line Up"],
  ["editor.action.moveLinesDownAction", "Move Line Down"],
  ["editor.action.smartSelect.expand", "Extend Selection"],
  ["editor.action.smartSelect.shrink", "Shrink Selection"],
  ["editor.action.joinLines", "Join Lines"],
  ["editor.action.transformToUppercase", "Toggle Case: Upper"],
  ["editor.action.transformToLowercase", "Toggle Case: Lower"],
  ["editor.foldAll", "Collapse All"],
  ["editor.unfoldAll", "Expand All"],
  ["git.commit", "Commit"],
  ["git.push", "Push"],
  ["git.pull", "Pull"],
  ["git.fetch", "Fetch"],
  ["git.checkout", "Branches (Checkout)"],
  ["git.stash", "Stash Changes"],
].map(([id, title]) => ({ id: id!, title: title! }));

class ActionIndex {
  private entries: ActionEntry[] | undefined;

  async all(): Promise<ActionEntry[]> {
    if (this.entries) return this.entries;
    const byId = new Map<string, ActionEntry>();
    for (const a of CORE_ACTIONS) byId.set(a.id, a);
    for (const ext of vscode.extensions.all) {
      const commands = ext.packageJSON?.contributes?.commands;
      if (!Array.isArray(commands)) continue;
      const nls = loadNls(ext.extensionPath);
      for (const c of commands) {
        if (typeof c?.command !== "string" || byId.has(c.command)) continue;
        const title = localize(c.title, nls);
        if (!title) continue;
        const category = localize(c.category, nls);
        byId.set(c.command, { id: c.command, title, category: category || undefined });
      }
    }
    // Commands without a known title still answer to their id (lowest rank).
    const known = await vscode.commands.getCommands(true);
    for (const id of known) if (!byId.has(id)) byId.set(id, { id, title: "" });
    this.entries = [...byId.values()];
    return this.entries;
  }

  invalidate() {
    this.entries = undefined;
  }
}

function loadNls(dir: string): Record<string, unknown> {
  try {
    return JSON.parse(fs.readFileSync(path.join(dir, "package.nls.json"), "utf8"));
  } catch {
    return {};
  }
}

function localize(value: unknown, nls: Record<string, unknown>): string {
  if (typeof value === "object" && value && "value" in value) value = (value as { value: unknown }).value;
  if (typeof value !== "string") return "";
  const m = /^%(.+)%$/.exec(value);
  if (!m) return value;
  const v = nls[m[1]!];
  if (typeof v === "string") return v;
  if (v && typeof v === "object" && "message" in v) return String((v as { message: unknown }).message);
  return "";
}

// ---------------------------------------------------------------------------------------
// Text (ripgrep shipped with VS Code)

/** VS Code ships ripgrep, but where depends on the version; fall back to `rg` on the PATH. */
let rgCache: string | null | undefined;
export function ripgrepPath(): string | undefined {
  if (rgCache !== undefined) return rgCache ?? undefined;
  const exe = process.platform === "win32" ? "rg.exe" : "rg";
  const candidates: string[] = [];
  for (const dir of ["node_modules.asar.unpacked", "node_modules"]) {
    const root = path.join(vscode.env.appRoot, dir, "@vscode");
    // VS Code < 1.10x: @vscode/ripgrep/bin/rg
    candidates.push(path.join(root, "ripgrep", "bin", exe));
    // Newer VS Code: @vscode/ripgrep-universal/bin/<platform>-<arch>/rg
    const universal = path.join(root, "ripgrep-universal", "bin");
    candidates.push(path.join(universal, `${process.platform}-${process.arch}`, exe));
    try {
      for (const sub of fs.readdirSync(universal)) if (sub.startsWith(process.platform)) candidates.push(path.join(universal, sub, exe));
    } catch {
      /* not this layout */
    }
  }
  for (const dir of (process.env.PATH ?? "").split(path.delimiter)) if (dir) candidates.push(path.join(dir, exe));
  rgCache = candidates.find((p) => fs.existsSync(p)) ?? null;
  return rgCache ?? undefined;
}

interface TextHit {
  file: string;
  line: number;
  col: number;
  text: string;
}

export function searchText(
  query: string,
  limit: number,
  token: vscode.CancellationToken,
  files: () => Promise<vscode.Uri[]>,
): Promise<TextHit[]> {
  const folders = vscode.workspace.workspaceFolders?.map((f) => f.uri.fsPath) ?? [];
  if (!folders.length || !query) return Promise.resolve([]);
  const rg = ripgrepPath();
  if (!rg) return scanFiles(query, limit, token, files);
  const args = ["--vimgrep", "--smart-case", "--fixed-strings", "--max-count", "5", "--max-columns", "300"];
  for (const g of excludedGlobs()) args.push("-g", `!${g}`);
  args.push("--", query, ...folders);
  return new Promise((resolve) => {
    const hits: TextHit[] = [];
    let buf = "";
    let proc: ChildProcess;
    try {
      proc = spawn(rg, args, { stdio: ["ignore", "pipe", "ignore"] });
    } catch {
      return resolve([]);
    }
    const stop = () => {
      proc.kill();
      resolve(hits);
    };
    token.onCancellationRequested(stop);
    proc.stdout!.setEncoding("utf8");
    proc.stdout!.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        const line = buf.slice(0, nl);
        buf = buf.slice(nl + 1);
        const m = /^(.*?):(\d+):(\d+):(.*)$/.exec(line);
        if (m) hits.push({ file: m[1]!, line: Number(m[2]), col: Number(m[3]), text: m[4]! });
        if (hits.length >= limit) return stop();
      }
    });
    proc.on("close", () => resolve(hits));
    proc.on("error", () => resolve(hits));
  });
}

/** Without ripgrep: read the workspace files ourselves (smart case, skips large and binary files). */
async function scanFiles(
  query: string,
  limit: number,
  token: vscode.CancellationToken,
  files: () => Promise<vscode.Uri[]>,
): Promise<TextHit[]> {
  const caseSensitive = query !== query.toLowerCase();
  const needle = caseSensitive ? query : query.toLowerCase();
  const hits: TextHit[] = [];
  for (const uri of await files()) {
    if (token.isCancellationRequested || hits.length >= limit) break;
    let text: string;
    try {
      const stat = await fs.promises.stat(uri.fsPath);
      if (stat.size > 1024 * 1024) continue;
      const buf = await fs.promises.readFile(uri.fsPath);
      if (buf.subarray(0, 8000).includes(0)) continue;
      text = buf.toString("utf8");
    } catch {
      continue;
    }
    const hay = caseSensitive ? text : text.toLowerCase();
    let perFile = 0;
    for (let at = hay.indexOf(needle); at >= 0 && perFile < 5 && hits.length < limit; at = hay.indexOf(needle, at + 1)) {
      const lineStart = text.lastIndexOf("\n", at - 1) + 1;
      const lineEnd = text.indexOf("\n", at);
      let line = 1;
      for (let i = text.indexOf("\n"); i >= 0 && i < at; i = text.indexOf("\n", i + 1)) line++;
      hits.push({ file: uri.fsPath, line, col: at - lineStart + 1, text: text.slice(lineStart, lineEnd < 0 ? undefined : lineEnd).slice(0, 300) });
      perFile++;
      at = lineEnd < 0 ? hay.length : lineEnd; // one hit per line, like rg
    }
  }
  return hits;
}

// ---------------------------------------------------------------------------------------

async function openAt(uri: vscode.Uri, line?: number, col?: number) {
  const options: vscode.TextDocumentShowOptions = { preview: false };
  if (line !== undefined) {
    const pos = new vscode.Position(Math.max(0, line - 1), Math.max(0, (col ?? 1) - 1));
    options.selection = new vscode.Range(pos, pos);
  }
  try {
    await vscode.window.showTextDocument(uri, options);
  } catch {
    // Binary or otherwise not a text document: let VS Code pick an editor.
    await vscode.commands.executeCommand("vscode.open", uri);
  }
}

export class SearchEverywhere implements vscode.Disposable {
  private readonly files = new FileIndex();
  private readonly actions = new ActionIndex();
  private readonly subs: vscode.Disposable[] = [this.files];
  private current: { pick: vscode.QuickPick<SeItem>; setTab: (t: SeTab) => void; tab: () => SeTab } | undefined;

  constructor(
    private readonly recent: RecentFiles,
    private readonly memento: vscode.Memento,
  ) {
    this.subs.push(vscode.extensions.onDidChange(() => this.actions.invalidate()));
  }

  dispose() {
    this.subs.forEach((d) => d.dispose());
  }

  /** Shift-Shift. A second Shift-Shift while open goes back to the All tab, like IDEA. */
  show(tab: SeTab = "all") {
    if (this.current) {
      this.current.setTab(tab);
      return;
    }
    const editor = vscode.window.activeTextEditor;
    const selected =
      editor && !editor.selection.isEmpty && editor.selection.isSingleLine
        ? editor.document.getText(editor.selection).trim()
        : "";
    this.open(tab, selected);
  }

  cycleTab(step: 1 | -1) {
    if (!this.current) return;
    const i = TABS.findIndex((t) => t.id === this.current!.tab());
    this.current.setTab(TABS[(i + step + TABS.length) % TABS.length]!.id);
  }

  private open(initialTab: SeTab, initialQuery: string) {
    const pick = vscode.window.createQuickPick<SeItem>();
    pick.matchOnDescription = false;
    pick.matchOnDetail = false;
    let tab = initialTab;
    let generation = 0;
    let cts: vscode.CancellationTokenSource | undefined;
    let debounce: NodeJS.Timeout | undefined;

    const render = () => {
      pick.title = TABS.map((t) => (t.id === tab ? `[${t.label}]` : t.label)).join("   ") + "      ⇥ Tab to switch";
      pick.placeholder =
        tab === "all"
          ? "Search everywhere: files, classes, symbols, actions, text  (File.ts:42 jumps to a line)"
          : `Search ${TABS.find((t) => t.id === tab)!.label.toLowerCase()}`;
      pick.buttons = TABS.filter((t) => t.id !== tab).map((t) => ({
        iconPath: new vscode.ThemeIcon(t.icon),
        tooltip: t.label,
      }));
    };

    const update = () => {
      const gen = ++generation;
      cts?.cancel();
      cts = new vscode.CancellationTokenSource();
      const token = cts.token;
      const query = pick.value;
      clearTimeout(debounce);
      pick.busy = true;
      // Instant sections first, then the slow ones (language servers, ripgrep).
      void this.collect(tab, query, false, token).then((items) => {
        if (gen === generation) pick.items = items;
      });
      debounce = setTimeout(async () => {
        const items = await this.collect(tab, query, true, token);
        if (gen !== generation) return;
        pick.items = items;
        pick.busy = false;
      }, 150);
    };

    const setTab = (t: SeTab) => {
      tab = t;
      render();
      update();
    };

    pick.onDidChangeValue(update);
    pick.onDidTriggerButton((b) => setTab(TABS.find((t) => t.label === b.tooltip)!.id));
    pick.onDidAccept(() => {
      const item = pick.selectedItems[0] ?? pick.activeItems[0];
      if (!item?.run) return;
      pick.hide();
      void item.run();
    });
    pick.onDidHide(() => {
      cts?.cancel();
      clearTimeout(debounce);
      pick.dispose();
      this.current = undefined;
      void vscode.commands.executeCommand("setContext", CONTEXT_KEY, false);
    });

    this.current = { pick, setTab, tab: () => tab };
    void vscode.commands.executeCommand("setContext", CONTEXT_KEY, true);
    pick.value = initialQuery;
    render();
    update();
    pick.show();
  }

  private async collect(tab: SeTab, rawQuery: string, slow: boolean, token: vscode.CancellationToken): Promise<SeItem[]> {
    const query = rawQuery.trim();
    const out: SeItem[] = [];
    const limit = tab === "all" ? ALL_TAB_LIMIT : TAB_LIMIT;
    const section = (title: string, items: SeItem[]) => {
      if (!items.length) return;
      out.push(separator(title), ...items);
    };

    if (!query) {
      if (tab === "all" || tab === "files") section("Recent Files", this.recentFileItems());
      if (tab === "all" || tab === "actions") section("Recent Actions", await this.recentActionItems());
      return out;
    }

    if (tab === "all" || tab === "classes") {
      if (slow) section("Classes", await this.symbolItems(query, limit, true, token));
    }
    if (tab === "all" || tab === "files") section("Files", await this.fileItems(query, limit));
    if (tab === "all" || tab === "symbols") {
      if (slow) section("Symbols", await this.symbolItems(query, limit, false, token));
    }
    if (tab === "all" || tab === "actions") section("Actions", await this.actionItems(query, limit));
    if ((tab === "all" && query.length >= 3) || tab === "text") {
      if (slow) section("Text", await this.textItems(query, limit, token));
    }
    // Our own ranking already filtered; keep VS Code from hiding items it would not match.
    for (const item of out) item.alwaysShow = true;
    return out;
  }

  private recentFileItems(): SeItem[] {
    const active = vscode.window.activeTextEditor?.document.uri.toString();
    return this.recent
      .list()
      .filter((u) => u.toString() !== active)
      .slice(0, 15)
      .map((uri) => this.fileItem(uri));
  }

  private fileItem(uri: vscode.Uri, line?: number, col?: number): SeItem {
    const rel = vscode.workspace.asRelativePath(uri, true);
    const dir = path.dirname(rel);
    return {
      label: `$(file) ${path.basename(uri.fsPath)}${line ? `:${line}` : ""}`,
      description: dir === "." ? "" : dir,
      run: () => openAt(uri, line, col),
    };
  }

  private async fileItems(query: string, limit: number): Promise<SeItem[]> {
    const { name, line, col } = splitLineSuffix(query);
    const hasSlash = /[/\\]/.test(name);
    const needle = name.replace(/\\/g, "/").replace(/\s+/g, "");
    const recentRank = new Map(this.recent.list().map((u, i) => [u.toString(), i]));
    const scored: Array<[number, vscode.Uri]> = [];
    for (const uri of await this.files.all()) {
      const rel = vscode.workspace.asRelativePath(uri, false);
      const base = path.basename(uri.fsPath);
      let score = fuzzyScore(needle, base);
      if (score === null && hasSlash) {
        const s = fuzzyScore(needle, rel);
        if (s !== null) score = s - 10;
      }
      if (score === null) continue;
      const r = recentRank.get(uri.toString());
      if (r !== undefined) score += 15 - Math.min(r, 15); // IDEA ranks recently opened files higher
      scored.push([score, uri]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit).map(([, uri]) => this.fileItem(uri, line, col));
  }

  private async symbolItems(query: string, limit: number, classesOnly: boolean, token: vscode.CancellationToken) {
    let symbols: vscode.SymbolInformation[] = [];
    try {
      symbols =
        (await vscode.commands.executeCommand<vscode.SymbolInformation[]>("vscode.executeWorkspaceSymbolProvider", query)) ?? [];
    } catch {
      return [];
    }
    if (token.isCancellationRequested) return [];
    const scored: Array<[number, vscode.SymbolInformation]> = [];
    const seen = new Set<string>();
    for (const s of symbols) {
      if (classesOnly !== CLASS_KINDS.has(s.kind)) continue;
      const key = `${s.name}@${s.location.uri}:${s.location.range.start.line}`;
      if (seen.has(key)) continue;
      seen.add(key);
      const score = fuzzyScore(query.replace(/\s+/g, ""), s.name);
      scored.push([score ?? -100, s]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit).map(
      ([, s]): SeItem => ({
        label: `$(${symbolIcon(s.kind)}) ${s.name}`,
        description: [s.containerName, vscode.workspace.asRelativePath(s.location.uri, false)].filter(Boolean).join(" · "),
        run: () =>
          openAt(s.location.uri, s.location.range.start.line + 1, s.location.range.start.character + 1),
      }),
    );
  }

  private async actionItems(query: string, limit: number): Promise<SeItem[]> {
    const q = query.replace(/\s+/g, " ");
    const scored: Array<[number, ActionEntry]> = [];
    for (const a of await this.actions.all()) {
      if (a.id.startsWith("_")) continue;
      const label = a.category ? `${a.category}: ${a.title}` : a.title;
      let score = label ? (fuzzyScore(q, a.title) ?? fuzzyScore(q, label)) : null;
      if (score === null) {
        const byId = fuzzyScore(q.replace(/ /g, ""), a.id);
        if (byId === null || q.length < 3) continue;
        score = byId - 30;
      }
      scored.push([score, a]);
    }
    scored.sort((a, b) => b[0] - a[0]);
    return scored.slice(0, limit).map(([, a]) => this.actionItem(a));
  }

  private actionItem(a: ActionEntry): SeItem {
    return {
      label: `$(run) ${a.title || a.id}`,
      description: a.title ? (a.category ? `${a.category} · ${a.id}` : a.id) : "",
      run: async () => {
        await this.rememberAction(a);
        await vscode.commands.executeCommand(a.id);
      },
    };
  }

  private async rememberAction(a: ActionEntry) {
    const list = this.memento.get<ActionEntry[]>("vsidea.recentActions", []).filter((x) => x.id !== a.id);
    list.unshift(a);
    await this.memento.update("vsidea.recentActions", list.slice(0, 15));
  }

  private async recentActionItems(): Promise<SeItem[]> {
    return this.memento.get<ActionEntry[]>("vsidea.recentActions", []).map((a) => this.actionItem(a));
  }

  private async textItems(query: string, limit: number, token: vscode.CancellationToken): Promise<SeItem[]> {
    const hits = await searchText(query, limit, token, () => this.files.all());
    if (!hits.length && !token.isCancellationRequested && this.current?.tab() === "text")
      return [{ label: "$(info) No text matches", description: ripgrepPath() ? "" : "ripgrep not found: searched with the built-in scanner" }];
    return hits.map(
      (h): SeItem => ({
        label: `$(whole-word) ${h.text.trim().slice(0, 160)}`,
        description: `${vscode.workspace.asRelativePath(h.file, false)}:${h.line}`,
        run: () => openAt(vscode.Uri.file(h.file), h.line, h.col),
      }),
    );
  }
}
