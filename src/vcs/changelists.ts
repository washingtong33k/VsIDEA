/**
 * Changelists and Shelf (IDEA), as two views in the Source Control side bar.
 *
 * Changelists: named groups of modified files. New changes land in the active list; files
 * move between lists by drag and drop or "Move to Changelist…"; a list can be committed or
 * shelved on its own. Assignments are kept per workspace.
 *
 * Shelf: puts changes aside (a patch plus copies of untracked files, stored in the
 * repository's .git folder, never in the working tree), reverts them, and brings them back
 * later with Unshelve.
 */
import * as vscode from "vscode";
import * as path from "path";
import * as fs from "fs";
import { git, repoRoot } from "./git";

const STATE_KEY = "vsidea.changelists";
const DEFAULT_LIST = "Changes";
const MIME = "application/vnd.code.tree.vsidea.changelists";

interface FileChange {
  rel: string;
  /** Porcelain XY status, e.g. " M", "A ", "??", "R ". */
  xy: string;
  /** For renames: the path before. */
  from?: string;
}

interface ListState {
  lists: Array<{ name: string; comment?: string }>;
  active: string;
  assign: Record<string, string>;
}

type Node = { kind: "list"; name: string } | { kind: "file"; list: string; change: FileChange };

interface Shelf {
  id: string;
  name: string;
  t: number;
  files: string[];
  untracked: string[];
}

type ShelfNode = { kind: "shelf"; shelf: Shelf } | { kind: "shelfFile"; shelf: Shelf; rel: string };

function statusLabel(xy: string): string {
  if (xy === "??") return "U";
  const c = xy[0] !== " " ? xy[0] : xy[1];
  return c ?? "M";
}

export async function gitStatus(root: string): Promise<FileChange[]> {
  const out = await git(["status", "--porcelain=v1", "-z", "-uall"], root);
  const parts = out.split("\0");
  const changes: FileChange[] = [];
  for (let i = 0; i < parts.length; i++) {
    const p = parts[i]!;
    if (p.length < 4) continue;
    const xy = p.slice(0, 2);
    const rel = p.slice(3);
    if (xy[0] === "R" || xy[0] === "C") changes.push({ rel, xy, from: parts[++i] });
    else changes.push({ rel, xy });
  }
  // Unmerged files belong to the merge tool, not to a changelist.
  return changes.filter((c) => !["DD", "AU", "UD", "UA", "DU", "AA", "UU"].includes(c.xy));
}

export class ChangelistsView implements vscode.TreeDataProvider<Node>, vscode.TreeDragAndDropController<Node>, vscode.Disposable {
  readonly dropMimeTypes = [MIME];
  readonly dragMimeTypes = [MIME, "text/uri-list"];
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;
  private readonly subs: vscode.Disposable[] = [];
  private root: string | undefined;
  private changes: FileChange[] = [];
  private timer: NodeJS.Timeout | undefined;
  readonly view: vscode.TreeView<Node>;
  readonly shelf: ShelfView;

  constructor(private readonly context: vscode.ExtensionContext) {
    this.shelf = new ShelfView(this);
    this.view = vscode.window.createTreeView("vsidea.changelists", { treeDataProvider: this, dragAndDropController: this, canSelectMany: true });
    this.subs.push(
      this.view,
      this.changed,
      vscode.window.createTreeView("vsidea.shelf", { treeDataProvider: this.shelf }),
      vscode.workspace.onDidSaveTextDocument(() => this.schedule()),
      vscode.workspace.onDidCreateFiles(() => this.schedule()),
      vscode.workspace.onDidDeleteFiles(() => this.schedule()),
      vscode.workspace.onDidRenameFiles(() => this.schedule()),
      vscode.workspace.onDidChangeWorkspaceFolders(() => {
        this.root = undefined;
        this.schedule();
      }),
    );
    this.watchGit();
    this.schedule();
  }

  dispose() {
    clearTimeout(this.timer);
    this.subs.forEach((d) => d.dispose());
  }

  /** The Git extension tells us when the repository changes (commits, checkouts, staging). */
  private watchGit() {
    const ext = vscode.extensions.getExtension<{ getAPI(v: 1): { repositories: Array<{ state: { onDidChange: vscode.Event<void> } }>; onDidOpenRepository: vscode.Event<{ state: { onDidChange: vscode.Event<void> } }> } }>("vscode.git");
    if (!ext) return;
    void Promise.resolve(ext.isActive ? ext.exports : ext.activate()).then((exports) => {
      try {
        const api = exports.getAPI(1);
        const hook = (r: { state: { onDidChange: vscode.Event<void> } }) => this.subs.push(r.state.onDidChange(() => this.schedule()));
        api.repositories.forEach(hook);
        this.subs.push(api.onDidOpenRepository(hook));
      } catch {
        /* git extension disabled */
      }
    });
  }

  schedule() {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.refresh(), 300);
  }

  async repo(): Promise<string | undefined> {
    if (this.root) return this.root;
    for (const f of vscode.workspace.workspaceFolders ?? []) {
      try {
        this.root = await repoRoot(f.uri);
        return this.root;
      } catch {
        /* not a repository */
      }
    }
    return undefined;
  }

  state(): ListState {
    const s = this.context.workspaceState.get<ListState>(STATE_KEY);
    const lists = s?.lists?.length ? s.lists : [{ name: DEFAULT_LIST }];
    const active = s?.active && lists.some((l) => l.name === s.active) ? s.active : lists[0]!.name;
    return { lists, active, assign: s?.assign ?? {} };
  }

  private async setState(s: ListState) {
    await this.context.workspaceState.update(STATE_KEY, s);
    this.changed.fire();
  }

  async refresh() {
    const root = await this.repo();
    if (!root) {
      this.changes = [];
      this.changed.fire();
      return;
    }
    try {
      this.changes = await gitStatus(root);
    } catch {
      this.changes = [];
    }
    // New changes go to the active list; files no longer changed leave their list.
    const s = this.state();
    const assign: Record<string, string> = {};
    for (const c of this.changes) assign[c.rel] = s.assign[c.rel] && s.lists.some((l) => l.name === s.assign[c.rel]) ? s.assign[c.rel]! : s.active;
    await this.setState({ ...s, assign });
    const count = this.changes.length;
    this.view.badge = count ? { value: count, tooltip: `${count} changed file${count === 1 ? "" : "s"}` } : undefined;
    this.shelf.refresh();
  }

  filesOf(list: string): FileChange[] {
    const s = this.state();
    return this.changes.filter((c) => (s.assign[c.rel] ?? s.active) === list);
  }

  getTreeItem(node: Node): vscode.TreeItem {
    if (node.kind === "list") {
      const s = this.state();
      const n = this.filesOf(node.name).length;
      const item = new vscode.TreeItem(node.name, n ? vscode.TreeItemCollapsibleState.Expanded : vscode.TreeItemCollapsibleState.None);
      item.description = `${node.name === s.active ? "active · " : ""}${n} file${n === 1 ? "" : "s"}`;
      item.iconPath = new vscode.ThemeIcon(node.name === s.active ? "folder-active" : "folder");
      item.contextValue = node.name === s.active ? "vsidea.changelist.active" : "vsidea.changelist";
      item.id = `list:${node.name}`;
      return item;
    }
    const uri = vscode.Uri.file(path.join(this.root!, node.change.rel));
    const item = new vscode.TreeItem(uri, vscode.TreeItemCollapsibleState.None);
    const dir = path.posix.dirname(node.change.rel);
    item.description = `${dir === "." ? "" : dir + " · "}${statusLabel(node.change.xy)}`;
    item.contextValue = "vsidea.changelistFile";
    item.id = `file:${node.change.rel}`;
    item.tooltip = `${node.change.rel} (${node.change.xy.trim() || "modified"})`;
    item.command =
      node.change.xy === "??" || node.change.xy[0] === "A"
        ? { command: "vscode.open", title: "Open", arguments: [uri] }
        : { command: "git.openChange", title: "Show Diff", arguments: [uri] };
    return item;
  }

  getChildren(node?: Node): Node[] {
    if (!node) return this.state().lists.map((l) => ({ kind: "list", name: l.name }));
    if (node.kind === "list") return this.filesOf(node.name).map((change) => ({ kind: "file", list: node.name, change }));
    return [];
  }

  handleDrag(source: readonly Node[], data: vscode.DataTransfer) {
    const rels = source.filter((n): n is Extract<Node, { kind: "file" }> => n.kind === "file").map((n) => n.change.rel);
    data.set(MIME, new vscode.DataTransferItem(rels));
  }

  async handleDrop(target: Node | undefined, data: vscode.DataTransfer) {
    const rels = data.get(MIME)?.value as string[] | undefined;
    if (!target || !rels?.length) return;
    await this.move(rels, target.kind === "list" ? target.name : target.list);
  }

  async move(rels: string[], list: string) {
    const s = this.state();
    if (!s.lists.some((l) => l.name === list)) s.lists.push({ name: list });
    for (const r of rels) s.assign[r] = list;
    await this.setState(s);
  }

  // ------------------------------------------------------------------------------------
  // Commands

  /** Files the command applies to: selected tree items, a clicked file, or the active editor. */
  private async targetRels(arg?: unknown, all?: unknown): Promise<string[]> {
    const root = await this.repo();
    if (!root) return [];
    const nodes = (Array.isArray(all) ? all : arg ? [arg] : []) as Array<Node | vscode.Uri | { resourceUri?: vscode.Uri }>;
    const rels: string[] = [];
    for (const n of nodes) {
      if (n instanceof vscode.Uri) rels.push(path.relative(root, n.fsPath).split(path.sep).join("/"));
      else if ("kind" in n && n.kind === "file") rels.push(n.change.rel);
      else if ("kind" in n && n.kind === "list") rels.push(...this.filesOf(n.name).map((c) => c.rel));
      else if ("resourceUri" in n && n.resourceUri) rels.push(path.relative(root, n.resourceUri.fsPath).split(path.sep).join("/"));
    }
    if (!rels.length && !nodes.length) {
      const doc = vscode.window.activeTextEditor?.document;
      if (doc?.uri.scheme === "file") rels.push(path.relative(root, doc.uri.fsPath).split(path.sep).join("/"));
    }
    return [...new Set(rels)];
  }

  async newList(): Promise<string | undefined> {
    const s = this.state();
    const name = await vscode.window.showInputBox({
      title: "New Changelist",
      placeHolder: "Name",
      validateInput: (v) => (s.lists.some((l) => l.name === v.trim()) ? "A changelist with this name exists" : undefined),
    });
    if (!name?.trim()) return undefined;
    const makeActive = await vscode.window.showQuickPick(["No", "Yes"], { title: `Make "${name.trim()}" the active changelist?` });
    await this.setState({ ...s, lists: [...s.lists, { name: name.trim() }], active: makeActive === "Yes" ? name.trim() : s.active });
    return name.trim();
  }

  async moveTo(arg?: unknown, all?: unknown) {
    const rels = await this.targetRels(arg, all);
    const changed = new Set(this.changes.map((c) => c.rel));
    const movable = rels.filter((r) => changed.has(r));
    if (!movable.length) {
      void vscode.window.showInformationMessage("No changed files to move.");
      return;
    }
    const s = this.state();
    const choice = await vscode.window.showQuickPick(
      [...s.lists.map((l) => ({ label: l.name, description: l.name === s.active ? "active" : "" })), { label: "$(add) New Changelist…", description: "" }],
      { title: `Move ${movable.length} file${movable.length === 1 ? "" : "s"} to Changelist` },
    );
    if (!choice) return;
    const target = choice.label.startsWith("$(add)") ? await this.newList() : choice.label;
    if (target) await this.move(movable, target);
  }

  async setActive(node?: Node) {
    if (node?.kind !== "list") return;
    await this.setState({ ...this.state(), active: node.name });
  }

  async rename(node?: Node) {
    if (node?.kind !== "list") return;
    const s = this.state();
    const name = await vscode.window.showInputBox({ title: "Rename Changelist", value: node.name });
    if (!name?.trim() || name.trim() === node.name || s.lists.some((l) => l.name === name.trim())) return;
    const n = name.trim();
    const assign = Object.fromEntries(Object.entries(s.assign).map(([k, v]) => [k, v === node.name ? n : v]));
    await this.setState({
      lists: s.lists.map((l) => (l.name === node.name ? { ...l, name: n } : l)),
      active: s.active === node.name ? n : s.active,
      assign,
    });
  }

  async remove(node?: Node) {
    if (node?.kind !== "list") return;
    const s = this.state();
    if (s.lists.length === 1) {
      void vscode.window.showInformationMessage("The last changelist cannot be deleted.");
      return;
    }
    const rest = s.lists.filter((l) => l.name !== node.name);
    const fallback = s.active === node.name ? rest[0]!.name : s.active;
    const assign = Object.fromEntries(Object.entries(s.assign).map(([k, v]) => [k, v === node.name ? fallback : v]));
    await this.setState({ lists: rest, active: fallback, assign });
  }

  /** Commit only the files of one changelist (IDEA's commit dialog with a changelist chosen). */
  async commit(node?: Node) {
    const root = await this.repo();
    if (!root) return;
    const list = node?.kind === "list" ? node.name : this.state().active;
    const files = this.filesOf(list);
    if (!files.length) {
      void vscode.window.showInformationMessage(`Changelist "${list}" has no changes.`);
      return;
    }
    const s = this.state();
    const message = await vscode.window.showInputBox({
      title: `Commit "${list}" (${files.length} file${files.length === 1 ? "" : "s"})`,
      prompt: files.map((f) => f.rel).slice(0, 8).join(", ") + (files.length > 8 ? ", …" : ""),
      value: s.lists.find((l) => l.name === list)?.comment ?? (list === DEFAULT_LIST ? "" : list),
      placeHolder: "Commit message",
    });
    if (!message?.trim()) return;
    const paths = files.flatMap((f) => (f.from ? [f.rel, f.from] : [f.rel]));
    try {
      await git(["add", "-A", "--", ...paths], root);
      await git(["commit", "-q", "-m", message, "--", ...paths], root);
      void vscode.window.showInformationMessage(`Committed ${files.length} file${files.length === 1 ? "" : "s"} from "${list}".`);
    } catch (err) {
      void vscode.window.showErrorMessage(`Commit failed: ${(err as Error).message}`);
    }
    await this.refresh();
  }

  async shelve(arg?: unknown, all?: unknown) {
    const root = await this.repo();
    if (!root) return void vscode.window.showErrorMessage("Shelve needs a Git repository.");
    let rels = await this.targetRels(arg, all);
    const node = arg as Node | undefined;
    const fromList = node && typeof node === "object" && "kind" in node && node.kind === "list" ? node.name : undefined;
    if (!arg) {
      // From the command palette: choose among all changed files, the active list preselected.
      const s = this.state();
      const picked = await vscode.window.showQuickPick(
        this.changes.map((c) => ({ label: c.rel, description: `${s.assign[c.rel] ?? s.active} · ${statusLabel(c.xy)}`, picked: (s.assign[c.rel] ?? s.active) === s.active, c })),
        { title: "Shelve Changes", canPickMany: true, placeHolder: "Files to shelve" },
      );
      if (!picked?.length) return;
      rels = picked.map((p) => p.c.rel);
    }
    const byRel = new Map(this.changes.map((c) => [c.rel, c]));
    const files = rels.map((r) => byRel.get(r)).filter((c): c is FileChange => !!c);
    if (!files.length) return void vscode.window.showInformationMessage("Nothing to shelve.");
    const name = await vscode.window.showInputBox({ title: `Shelve ${files.length} file${files.length === 1 ? "" : "s"}`, value: fromList ?? "Shelved changes", placeHolder: "Shelf name" });
    if (!name?.trim()) return;
    try {
      await this.shelf.create(root, name.trim(), files);
      void vscode.window.showInformationMessage(`Shelved ${files.length} file${files.length === 1 ? "" : "s"} as "${name.trim()}".`);
    } catch (err) {
      void vscode.window.showErrorMessage(`Shelve failed: ${(err as Error).message}`);
    }
    await this.refresh();
  }
}

// ----------------------------------------------------------------------------------------

export class ShelfView implements vscode.TreeDataProvider<ShelfNode> {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeTreeData = this.changed.event;

  constructor(private readonly lists: ChangelistsView) {}

  refresh() {
    this.changed.fire();
  }

  private async dir(root: string): Promise<string> {
    const gitDir = (await git(["rev-parse", "--absolute-git-dir"], root)).trim();
    const d = path.join(gitDir, "vsidea-shelf");
    fs.mkdirSync(d, { recursive: true });
    return d;
  }

  async all(): Promise<Shelf[]> {
    const root = await this.lists.repo();
    if (!root) return [];
    const d = await this.dir(root);
    const out: Shelf[] = [];
    for (const id of fs.readdirSync(d)) {
      try {
        out.push({ ...JSON.parse(fs.readFileSync(path.join(d, id, "meta.json"), "utf8")), id });
      } catch {
        /* incomplete shelf */
      }
    }
    return out.sort((a, b) => b.t - a.t);
  }

  getTreeItem(node: ShelfNode): vscode.TreeItem {
    if (node.kind === "shelf") {
      const n = node.shelf.files.length + node.shelf.untracked.length;
      const item = new vscode.TreeItem(node.shelf.name, vscode.TreeItemCollapsibleState.Collapsed);
      item.description = `${new Date(node.shelf.t).toLocaleString()} · ${n} file${n === 1 ? "" : "s"}`;
      item.iconPath = new vscode.ThemeIcon("archive");
      item.contextValue = "vsidea.shelf";
      item.id = `shelf:${node.shelf.id}`;
      return item;
    }
    const item = new vscode.TreeItem(vscode.Uri.file(node.rel), vscode.TreeItemCollapsibleState.None);
    item.description = path.posix.dirname(node.rel) === "." ? "" : path.posix.dirname(node.rel);
    item.contextValue = "vsidea.shelfFile";
    item.command = { command: "vsidea.shelf.showPatch", title: "Show Patch", arguments: [{ kind: "shelf", shelf: node.shelf }] };
    return item;
  }

  async getChildren(node?: ShelfNode): Promise<ShelfNode[]> {
    if (!node) return (await this.all()).map((shelf) => ({ kind: "shelf", shelf }));
    if (node.kind === "shelf") return [...node.shelf.files, ...node.shelf.untracked].map((rel) => ({ kind: "shelfFile", shelf: node.shelf, rel }));
    return [];
  }

  /** Saves the changes as a patch (+ untracked copies), then reverts them in the working tree. */
  async create(root: string, name: string, files: FileChange[]) {
    const untracked = files.filter((f) => f.xy === "??").map((f) => f.rel);
    const tracked = files.filter((f) => f.xy !== "??").flatMap((f) => (f.from ? [f.rel, f.from] : [f.rel]));
    const id = `${Date.now()}`;
    const d = path.join(await this.dir(root), id);
    fs.mkdirSync(d, { recursive: true });
    const patch = tracked.length ? await git(["diff", "--binary", "HEAD", "--", ...tracked], root, true) : "";
    fs.writeFileSync(path.join(d, "changes.patch"), patch, "latin1");
    for (const rel of untracked) {
      const target = path.join(d, "untracked", rel);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(root, rel), target);
    }
    const shelf: Omit<Shelf, "id"> = { name, t: Date.now(), files: tracked, untracked };
    fs.writeFileSync(path.join(d, "meta.json"), JSON.stringify(shelf, null, 2));

    // Revert: files in HEAD come back from HEAD; files new since HEAD are removed.
    if (tracked.length) {
      const inHead = new Set((await git(["ls-tree", "-r", "--name-only", "HEAD", "--", ...tracked], root)).split("\n").filter(Boolean));
      const restore = tracked.filter((r) => inHead.has(r));
      const added = tracked.filter((r) => !inHead.has(r));
      if (restore.length) await git(["checkout", "HEAD", "--", ...restore], root);
      if (added.length) {
        await git(["rm", "-q", "--cached", "--ignore-unmatch", "-f", "--", ...added], root);
        for (const r of added) fs.rmSync(path.join(root, r), { force: true });
      }
    }
    for (const r of untracked) fs.rmSync(path.join(root, r), { force: true });
    this.refresh();
  }

  async unshelve(node?: ShelfNode) {
    const root = await this.lists.repo();
    if (!root) return;
    const shelf = node?.shelf ?? (await this.choose("Unshelve"));
    if (!shelf) return;
    const d = path.join(await this.dir(root), shelf.id);
    const patchFile = path.join(d, "changes.patch");
    const conflicts: string[] = [];
    if (fs.statSync(patchFile).size > 0) {
      try {
        await git(["apply", "--binary", patchFile], root);
      } catch {
        try {
          // The files changed since shelving: merge through the index, then leave the result unstaged.
          await git(["apply", "--3way", "--binary", patchFile], root);
          await git(["reset", "-q", "--", ...shelf.files], root).catch(() => undefined);
        } catch (err) {
          conflicts.push((err as Error).message.trim());
        }
      }
    }
    for (const rel of shelf.untracked) {
      const target = path.join(root, rel);
      if (fs.existsSync(target)) {
        const ok = await vscode.window.showWarningMessage(`${rel} exists. Overwrite it with the shelved version?`, { modal: true }, "Overwrite");
        if (ok !== "Overwrite") continue;
      }
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.copyFileSync(path.join(d, "untracked", rel), target);
    }
    if (conflicts.length) {
      void vscode.window.showErrorMessage(`Unshelve had conflicts; the shelf was kept. ${conflicts[0]}`);
    } else {
      // The files return to a changelist named after the shelf, as in IDEA.
      await this.lists.refresh();
      await this.lists.move([...shelf.files, ...shelf.untracked], shelf.name);
      if (vscode.workspace.getConfiguration("vsidea.shelf").get<boolean>("removeAppliedShelves", true)) fs.rmSync(d, { recursive: true, force: true });
      void vscode.window.showInformationMessage(`Unshelved "${shelf.name}".`);
    }
    await this.lists.refresh();
  }

  async remove(node?: ShelfNode) {
    const root = await this.lists.repo();
    const shelf = node?.shelf ?? (await this.choose("Delete Shelf"));
    if (!root || !shelf) return;
    const ok = await vscode.window.showWarningMessage(`Delete shelf "${shelf.name}"? Its changes are lost.`, { modal: true }, "Delete");
    if (ok !== "Delete") return;
    fs.rmSync(path.join(await this.dir(root), shelf.id), { recursive: true, force: true });
    this.refresh();
  }

  async showPatch(node?: ShelfNode) {
    const root = await this.lists.repo();
    const shelf = node?.shelf ?? (await this.choose("Show Shelved Patch"));
    if (!root || !shelf) return;
    const doc = await vscode.workspace.openTextDocument(path.join(await this.dir(root), shelf.id, "changes.patch"));
    await vscode.languages.setTextDocumentLanguage(doc, "diff");
    await vscode.window.showTextDocument(doc, { preview: true });
  }

  private async choose(title: string): Promise<Shelf | undefined> {
    const shelves = await this.all();
    if (!shelves.length) {
      void vscode.window.showInformationMessage("The shelf is empty.");
      return undefined;
    }
    const pick = await vscode.window.showQuickPick(
      shelves.map((s) => ({ label: `$(archive) ${s.name}`, description: new Date(s.t).toLocaleString(), s })),
      { title },
    );
    return pick?.s;
  }
}
