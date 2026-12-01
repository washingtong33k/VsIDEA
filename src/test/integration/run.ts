/**
 * Runs the integration suite in a real VS Code: `npm run test:integration`.
 * Uses VSCODE_EXECUTABLE (or the macOS default install) when set, else downloads VS Code.
 */
import * as path from "path";
import * as fs from "fs";
import * as os from "os";
import { execFileSync } from "child_process";
import { runTests } from "@vscode/test-electron";

async function main() {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "vsidea-it-"));
  const git = (...args: string[]) => execFileSync("git", args, { cwd: repo, stdio: "pipe" });
  git("init", "-q", "-b", "main");
  git("config", "user.email", "test@example.com");
  git("config", "user.name", "Test");
  const write = (text: string) => fs.writeFileSync(path.join(repo, "app.ts"), text);
  write("const a = 0, b = 0;\nfunction f() {\n  return 1;\n}\nconst last = 0;\n");
  git("add", ".");
  git("commit", "-qm", "base");
  git("checkout", "-qb", "feature");
  write("const a = 0, b = 2;\nfunction f() {\n  return 2;\n}\nconst last = 0;\nconst theirs = true;\n");
  git("commit", "-qam", "theirs");
  git("checkout", "-q", "main");
  write("const a = 1, b = 0;\nfunction f() {\n  return 3;\n}\nconst last = 0;\n");
  git("commit", "-qam", "ours");
  try {
    git("merge", "-q", "feature");
  } catch {
    /* conflict expected */
  }
  fs.writeFileSync(path.join(repo, "other.ts"), "export const x = 1;\n");

  const mac = ["Code", "Electron"].map((b) => `/Applications/Visual Studio Code.app/Contents/MacOS/${b}`).find((p) => fs.existsSync(p));
  const vscodeExecutablePath = process.env.VSCODE_EXECUTABLE ?? mac;
  // The IPC socket path must stay short (macOS limit), so keep the profile in a short temp dir.
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), "vsi-"));
  await runTests({
    vscodeExecutablePath,
    extensionDevelopmentPath: path.resolve(__dirname, "../../.."),
    extensionTestsPath: path.resolve(__dirname, "suite"),
    launchArgs: [repo, `--user-data-dir=${profile}/u`, `--extensions-dir=${profile}/e`, "--disable-extensions", "--skip-welcome", "--skip-release-notes"],
    extensionTestsEnv: { VSIDEA_TEST_REPO: repo },
  });
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
