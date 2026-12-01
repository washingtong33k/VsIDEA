import { test } from "node:test";
import assert from "node:assert/strict";
import { fuzzyScore, splitLineSuffix } from "../fuzzy";
import { matchGlob } from "../glob";

test("fuzzy matches IDEA-style camel humps and rejects non-matches", () => {
  assert.notEqual(fuzzyScore("uCo", "UserController.ts"), null);
  assert.notEqual(fuzzyScore("usrctl", "UserController.ts"), null);
  assert.equal(fuzzyScore("xyz", "UserController.ts"), null);
  assert.equal(fuzzyScore("tsu", "user.ts"), null, "characters must come in order");
});

test("fuzzy ranks exact, prefix and word-start matches higher", () => {
  const s = (q: string, t: string) => fuzzyScore(q, t)!;
  assert.ok(s("main", "main.ts") > s("main", "domain.ts"), "prefix beats middle");
  assert.ok(s("main.ts", "main.ts") > s("main", "main.ts"), "exact beats prefix");
  assert.ok(s("uc", "UserController.ts") > s("uc", "lucky.ts"), "camel humps beat a plain substring");
});

test("File.ts:42:7 splits into a name and a position", () => {
  assert.deepEqual(splitLineSuffix("Foo.ts:42"), { name: "Foo.ts", line: 42, col: undefined });
  assert.deepEqual(splitLineSuffix("Foo.ts:42:7"), { name: "Foo.ts", line: 42, col: 7 });
  assert.deepEqual(splitLineSuffix("Foo.ts"), { name: "Foo.ts" });
});

test("globs used by auto save and Local History", () => {
  assert.ok(matchGlob("**/node_modules/**", "node_modules/react/index.js"));
  assert.ok(matchGlob("**/node_modules/**", "packages/a/node_modules/x.js"));
  assert.ok(matchGlob("*.log", "debug.log"));
  assert.ok(!matchGlob("*.log", "logs/debug.log"), "* stops at a slash");
  assert.ok(matchGlob("src/**/*.{ts,tsx}", "src/ui/App.tsx"));
  assert.ok(!matchGlob("src/**/*.{ts,tsx}", "src/ui/App.css"));
  assert.ok(matchGlob("**/.git/**", ".git/HEAD"));
});
