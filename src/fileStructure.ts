/**
 * File Structure popup (IDEA ⌘F12 / Ctrl+F12): the outline of the current file as a
 * filterable list, the symbol at the caret preselected, the editor following the
 * selection while you move through the list, Enter to jump, Escape to go back.
 */
import * as vscode from "vscode";
import { fuzzyScore } from "./fuzzy";

interface Entry extends vscode.QuickPickItem {
  range: vscode.Range;
  selection: vscode.Range;
  depth: number;
}

function icon(kind: vscode.SymbolKind): string {
  const name = vscode.SymbolKind[kind] ?? "misc";
  const map: Record<string, string> = { TypeParameter: "type-parameter", EnumMember: "enum-member" };
  return `symbol-${map[name] ?? name.toLowerCase()}`;
}

function flatten(symbols: readonly (vscode.DocumentSymbol | vscode.SymbolInformation)[], depth = 0, out: Entry[] = []): Entry[] {
  const sorted = [...symbols].sort((a, b) => rangeOf(a).start.compareTo(rangeOf(b).start));
  for (const s of sorted) {
    const range = rangeOf(s);
    const selection = "selectionRange" in s ? s.selectionRange : range;
    out.push({
      label: `${" ".repeat(depth)}$(${icon(s.kind)}) ${s.name}`,
      description: "detail" in s ? s.detail : undefined,
      range,
      selection,
      depth,
      alwaysShow: true,
    });
    if ("children" in s && s.children.length) flatten(s.children, depth + 1, out);
  }
  return out;
}

const rangeOf = (s: vscode.DocumentSymbol | vscode.SymbolInformation) => ("range" in s ? s.range : s.location.range);

export async function showFileStructure() {
  const editor = vscode.window.activeTextEditor;
  if (!editor) return;
  const doc = editor.document;
  const symbols = await vscode.commands.executeCommand<(vscode.DocumentSymbol | vscode.SymbolInformation)[]>(
    "vscode.executeDocumentSymbolProvider",
    doc.uri,
  );
  if (!symbols?.length) {
    void vscode.window.showInformationMessage("No structure available for this file (no language server symbols).");
    return;
  }
  const all = flatten(symbols);
  const caret = editor.selection.active;
  // The innermost symbol containing the caret.
  const current = [...all].reverse().find((e) => e.range.contains(caret));
  const originalSelection = editor.selection;
  const originalVisible = editor.visibleRanges[0];

  const pick = vscode.window.createQuickPick<Entry>();
  pick.title = `File Structure — ${vscode.workspace.asRelativePath(doc.uri)}`;
  pick.placeholder = "Type to filter symbols (camel humps work: gUN → getUserName)";
  pick.matchOnDescription = false;
  pick.items = all;
  if (current) pick.activeItems = [current];

  let accepted = false;
  const reveal = (e: Entry | undefined) => {
    if (!e) return;
    editor.revealRange(e.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
    editor.selection = new vscode.Selection(e.selection.start, e.selection.start);
  };
  pick.onDidChangeValue((q) => {
    const query = q.replace(/\s+/g, "");
    if (!query) {
      pick.items = all;
      return;
    }
    // Keep the outline order (IDEA does), but only the symbols that match.
    pick.items = all.filter((e) => fuzzyScore(query, e.label.replace(/^[ \s]*\$\([^)]*\)\s*/, "")) !== null);
  });
  pick.onDidChangeActive((items) => reveal(items[0]));
  pick.onDidAccept(() => {
    accepted = true;
    reveal(pick.activeItems[0]);
    pick.hide();
  });
  pick.onDidHide(() => {
    if (!accepted) {
      editor.selection = originalSelection;
      if (originalVisible) editor.revealRange(originalVisible, vscode.TextEditorRevealType.AtTop);
    }
    pick.dispose();
  });
  pick.show();
}
