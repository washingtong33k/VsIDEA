#!/usr/bin/env node
/**
 * Builds the VSIDEA file icon theme from the IntelliJ Platform "New UI" icons published at
 * https://intellij-icons.jetbrains.design (the same SVGs as JetBrains/intellij-community).
 *
 * Licensing: platform icons (set "AllIcons") are fetched from JetBrains/intellij-community,
 * which is Apache-2.0 as a whole. Plugin icons come from the site, which notes that most
 * are Apache-2.0 and that each SVG's header says which license applies: those are kept
 * only when their header names the Apache 2.0 license; the rest are reported and left out.
 *
 *   node scripts/fetch-icons.mjs     → icons/svg/*.svg + icons/vsidea-icon-theme.json
 */
import { mkdir, writeFile, rm } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUT = path.join(ROOT, "icons");
const SITE = "https://intellij-icons.jetbrains.design/icons";
const COMMUNITY = "https://raw.githubusercontent.com/JetBrains/intellij-community/master/platform/icons/src";

/** id → [icon set, section, name] on the site. */
const ICONS = {
  // generic
  file: ["AllIcons", "expui/fileTypes", "text"],
  unknown: ["AllIcons", "expui/fileTypes", "anyType"],
  folder: ["AllIcons", "expui/nodes", "folder"],
  sourceRoot: ["AllIcons", "expui/nodes", "sourceRoot"],
  testRoot: ["AllIcons", "expui/nodes", "testRoot"],
  resourcesRoot: ["AllIcons", "expui/nodes", "resourcesRoot"],
  testResourcesRoot: ["AllIcons", "expui/nodes", "testResourcesRoot"],
  excludeRoot: ["AllIcons", "expui/nodes", "excludeRoot"],
  libraryFolder: ["AllIcons", "expui/nodes", "libraryFolder"],
  logFolder: ["AllIcons", "expui/nodes", "logFolder"],
  folderGithub: ["AllIcons", "expui/nodes", "folderGithub"],
  webFolder: ["AllIcons", "expui/nodes", "webFolder"],
  ideaProject: ["AllIcons", "expui/nodes", "ideaProject"],
  generatedSource: ["AllIcons", "expui/nodes", "generatedSource"],
  // file types (platform)
  actionScript: ["AllIcons", "expui/fileTypes", "actionScript"],
  archive: ["AllIcons", "expui/fileTypes", "archive"],
  binaryData: ["AllIcons", "expui/fileTypes", "binaryData"],
  config: ["AllIcons", "expui/fileTypes", "config"],
  css: ["AllIcons", "expui/fileTypes", "css"],
  csv: ["AllIcons", "expui/fileTypes", "csv"],
  editorConfig: ["AllIcons", "expui/fileTypes", "editorConfig"],
  font: ["AllIcons", "expui/fileTypes", "font"],
  gitignore: ["AllIcons", "expui/fileTypes", "gitignore"],
  html: ["AllIcons", "expui/fileTypes", "html"],
  http: ["AllIcons", "expui/fileTypes", "http"],
  image: ["AllIcons", "expui/fileTypes", "image"],
  java: ["AllIcons", "expui/fileTypes", "java"],
  javaClass: ["AllIcons", "expui/fileTypes", "javaClass"],
  javaScript: ["AllIcons", "expui/fileTypes", "javaScript"],
  json: ["AllIcons", "expui/fileTypes", "json"],
  jsonSchema: ["AllIcons", "expui/fileTypes", "jsonSchema"],
  jsp: ["AllIcons", "expui/fileTypes", "jsp"],
  manifest: ["AllIcons", "expui/fileTypes", "manifest"],
  windows: ["AllIcons", "expui/fileTypes", "microsoftWindows"],
  patch: ["AllIcons", "expui/fileTypes", "patch"],
  perl: ["AllIcons", "expui/fileTypes", "perl"],
  properties: ["AllIcons", "expui/fileTypes", "properties"],
  regexp: ["AllIcons", "expui/fileTypes", "regexp"],
  shell: ["AllIcons", "expui/fileTypes", "shell"],
  sourceMap: ["AllIcons", "expui/fileTypes", "sourceMap"],
  xhtml: ["AllIcons", "expui/fileTypes", "xhtml"],
  xml: ["AllIcons", "expui/fileTypes", "xml"],
  xsd: ["AllIcons", "expui/fileTypes", "xsd"],
  yaml: ["AllIcons", "expui/fileTypes", "yaml"],
  i18n: ["AllIcons", "expui/fileTypes", "i18n"],
  idl: ["AllIcons", "expui/fileTypes", "idl"],
  lock: ["AllIcons", "expui/ultimate", "lock"],
  php: ["AllIcons", "expui/language", "php"],
  scala: ["AllIcons", "expui/language", "scala"],
  // file types (language plugins)
  csharp: ["AllIcons", "expui/fileTypes", "Csharp"],
  c: ["CidrLangIcons", "icons/expui/fileTypes", "c"],
  cpp: ["CidrLangIcons", "icons/expui/fileTypes", "cpp"],
  h: ["CidrLangIcons", "icons/expui/fileTypes", "h"],
  objc: ["CidrLangIcons", "icons/expui/fileTypes", "m"],
  cuda: ["CidrLangIcons", "icons/expui/fileTypes", "cu"],
  asm: ["CidrAsmIcons", "icons/expui/fileTypes", "asm"],
  typeScript: ["JavaScriptCoreIcons", "icons/expui/fileTypes", "typeScript"],
  tsx: ["JavaScriptCoreIcons", "icons/expui/fileTypes", "tsx"],
  jsx: ["JavaScriptCoreIcons", "icons/expui/fileTypes", "jsx"],
  tsTest: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "tsTest"],
  jsTest: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "jsTest"],
  npm: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "npm"],
  eslint: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "eslint"],
  prettier: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "prettier"],
  stylelint: ["JavaScriptLanguageIcons", "icons/expui/fileTypes", "stylelint"],
  sql: ["DatabaseIcons", "icons/expui", "sql"],
  kotlin: ["KotlinBaseResourcesIcons", "org/jetbrains/kotlin/idea/icons/expui", "kotlin"],
  kotlinScript: ["KotlinBaseResourcesIcons", "org/jetbrains/kotlin/idea/icons/expui", "kotlinScript"],
  python: ["PythonParserIcons", "icons/com/jetbrains/python/parser/expui", "python"],
  go: ["GoGeneratedIcons", "icons/expui", "go"],
  rust: ["RustroverCommonIcons", "icons/expui", "rustFile"],
  ruby: ["RubyIcons", "icons/expui/ruby", "ruby"],
  dart: ["DartIcons", "icons/expui", "dart"],
  less: ["LessIcons", "icons/expui", "less"],
  sass: ["SassIcons", "org/jetbrains/plugins/sass/expui", "sass"],
  markdown: ["MarkdownIcons", "icons/expui", "markdown"],
  gradle: ["GradleIcons", "icons/expui", "gradle"],
  groovy: ["AllIcons", "expui/fileTypes", "groovy"],
  cmake: ["CMakeIcons", "icons/expui", "CMake"],
  makefile: ["MakefileIcons", "icons/expui", "makefile"],
  docker: ["AllIcons", "expui/fileTypes", "docker"],
  graphql: ["AllIcons", "expui/fileTypes", "graphql"],
  jupyter: ["AllIcons", "expui/fileTypes", "jupyter"],
  jenkins: ["AllIcons", "expui/fileTypes", "jenkins"],
};

const EXTENSIONS = {
  java: "java", class: "javaClass", jar: "archive", war: "archive", ear: "archive",
  kt: "kotlin", kts: "kotlinScript", scala: "scala", sc: "scala", groovy: "groovy", gradle: "gradle",
  js: "javaScript", mjs: "javaScript", cjs: "javaScript", jsx: "jsx",
  ts: "typeScript", mts: "typeScript", cts: "typeScript", tsx: "tsx",
  "test.ts": "tsTest", "spec.ts": "tsTest", "test.tsx": "tsTest", "spec.tsx": "tsTest",
  "test.js": "jsTest", "spec.js": "jsTest", "test.jsx": "jsTest", "spec.jsx": "jsTest",
  "d.ts": "typeScript", map: "sourceMap", as: "actionScript",
  json: "json", jsonc: "json", json5: "json", "schema.json": "jsonSchema",
  html: "html", htm: "html", xhtml: "xhtml", jsp: "jsp", jspx: "jsp",
  css: "css", scss: "sass", sass: "sass", less: "less",
  xml: "xml", xsd: "xsd", wsdl: "xml", plist: "xml", svg: "image",
  yaml: "yaml", yml: "yaml", toml: "config", ini: "config", cfg: "config", conf: "config",
  properties: "properties", env: "properties",
  md: "markdown", markdown: "markdown", mdx: "markdown",
  sh: "shell", bash: "shell", zsh: "shell", fish: "shell", bat: "windows", cmd: "windows", ps1: "windows",
  py: "python", pyi: "python", pyw: "python", ipynb: "jupyter",
  go: "go", rs: "rust", rb: "ruby", erb: "ruby", php: "php", dart: "dart", pl: "perl", pm: "perl",
  cs: "csharp", c: "c", cc: "cpp", cpp: "cpp", cxx: "cpp", h: "h", hh: "h", hpp: "h", hxx: "h",
  m: "objc", mm: "objc", cu: "cuda", cuh: "cuda", asm: "asm", s: "asm",
  sql: "sql", graphql: "graphql", gql: "graphql", http: "http", rest: "http",
  proto: "idl", idl: "idl", thrift: "idl",
  csv: "csv", tsv: "csv", lock: "lock", patch: "patch", diff: "patch", regexp: "regexp",
  png: "image", jpg: "image", jpeg: "image", gif: "image", webp: "image", ico: "image", bmp: "image", avif: "image",
  ttf: "font", otf: "font", woff: "font", woff2: "font", eot: "font",
  zip: "archive", tar: "archive", gz: "archive", tgz: "archive", "7z": "archive", rar: "archive", bz2: "archive", xz: "archive",
  bin: "binaryData", exe: "binaryData", dll: "binaryData", so: "binaryData", dylib: "binaryData", o: "binaryData", wasm: "binaryData",
  mf: "manifest", po: "i18n", pot: "i18n", cmake: "cmake", mk: "makefile",
};

const FILE_NAMES = {
  "package.json": "npm", "package-lock.json": "npm", ".npmrc": "npm",
  "yarn.lock": "lock", "pnpm-lock.yaml": "lock", "Cargo.lock": "lock", "poetry.lock": "lock", "Gemfile.lock": "lock",
  ".gitignore": "gitignore", ".gitattributes": "gitignore", ".gitmodules": "gitignore", ".dockerignore": "gitignore",
  ".editorconfig": "editorConfig", "dockerfile": "docker", "Dockerfile": "docker", "docker-compose.yml": "docker",
  "docker-compose.yaml": "docker", "compose.yml": "docker", "compose.yaml": "docker",
  "makefile": "makefile", "Makefile": "makefile", "GNUmakefile": "makefile", "CMakeLists.txt": "cmake",
  "Jenkinsfile": "jenkins", "MANIFEST.MF": "manifest", "build.gradle": "gradle", "build.gradle.kts": "gradle",
  "settings.gradle": "gradle", "settings.gradle.kts": "gradle", "gradlew": "shell", "gradlew.bat": "windows",
  ".eslintrc": "eslint", ".eslintrc.js": "eslint", ".eslintrc.cjs": "eslint", ".eslintrc.json": "eslint",
  "eslint.config.js": "eslint", "eslint.config.mjs": "eslint", "eslint.config.cjs": "eslint", "eslint.config.ts": "eslint",
  ".prettierrc": "prettier", ".prettierrc.json": "prettier", ".prettierrc.js": "prettier", "prettier.config.js": "prettier",
  ".stylelintrc": "stylelint", ".stylelintrc.json": "stylelint", "stylelint.config.js": "stylelint",
  "tsconfig.json": "typeScript", "jsconfig.json": "javaScript", ".env": "properties", ".env.local": "properties",
  "requirements.txt": "python", "pyproject.toml": "python", "Gemfile": "ruby", "Rakefile": "ruby",
  "go.mod": "go", "go.sum": "go", "Cargo.toml": "rust", "pubspec.yaml": "dart",
};

const FOLDER_NAMES = {
  src: "sourceRoot", lib: "sourceRoot", app: "sourceRoot",
  test: "testRoot", tests: "testRoot", __tests__: "testRoot", spec: "testRoot", e2e: "testRoot",
  resources: "resourcesRoot", assets: "resourcesRoot", public: "webFolder", static: "webFolder", www: "webFolder",
  node_modules: "libraryFolder", vendor: "libraryFolder", ".venv": "libraryFolder", venv: "libraryFolder",
  out: "excludeRoot", dist: "excludeRoot", build: "excludeRoot", target: "excludeRoot", ".next": "excludeRoot", coverage: "excludeRoot",
  generated: "generatedSource", gen: "generatedSource",
  logs: "logFolder", log: "logFolder", ".github": "folderGithub", ".idea": "ideaProject", ".vscode": "ideaProject",
};

const LANGUAGE_IDS = {
  java: "java", kotlin: "kotlin", scala: "scala", groovy: "groovy", javascript: "javaScript", javascriptreact: "jsx",
  typescript: "typeScript", typescriptreact: "tsx", json: "json", jsonc: "json", html: "html", css: "css", scss: "sass",
  less: "less", xml: "xml", yaml: "yaml", markdown: "markdown", shellscript: "shell", bat: "windows", powershell: "windows",
  python: "python", go: "go", rust: "rust", ruby: "ruby", php: "php", dart: "dart", perl: "perl", csharp: "csharp",
  c: "c", cpp: "cpp", "objective-c": "objc", sql: "sql", graphql: "graphql", dockerfile: "docker", makefile: "makefile",
  properties: "properties", ini: "config", ignore: "gitignore", plaintext: "file", "jupyter": "jupyter", diff: "patch",
};

const apache = (svg) => /<!--[^>]*Apache[ -]2\.0[^>]*-->/i.test(svg.slice(0, 400));

async function get(url) {
  const res = await fetch(url);
  if (!res.ok) return null;
  const text = await res.text();
  return text.trimStart().startsWith("<") ? text : null;
}

await rm(path.join(OUT, "svg"), { recursive: true, force: true });
await mkdir(path.join(OUT, "svg"), { recursive: true });

const kept = new Set();
const skipped = [];
await Promise.all(
  Object.entries(ICONS).map(async ([id, [set, section, name]]) => {
    const community = set === "AllIcons";
    const base = community ? `${COMMUNITY}/${section}/${name}` : `${SITE}/${set}/${section}/${name}`;
    const light = await get(`${base}.svg`);
    const dark = (await get(`${base}_dark.svg`)) ?? light;
    if (!light) return skipped.push(`${id}: not found`);
    if (!community && (!apache(light) || !apache(dark))) return skipped.push(`${id}: no Apache-2.0 header (${set})`);
    await writeFile(path.join(OUT, "svg", `${id}.svg`), light);
    await writeFile(path.join(OUT, "svg", `${id}_dark.svg`), dark);
    kept.add(id);
  }),
);

const pick = (map) => Object.fromEntries(Object.entries(map).filter(([, id]) => kept.has(id)));
const variant = (map, suffix) => Object.fromEntries(Object.entries(pick(map)).map(([k, id]) => [k, id + suffix]));
const folderOf = (suffix) => {
  const names = variant(FOLDER_NAMES, suffix);
  return { folderNames: names, folderNamesExpanded: names };
};
const iconDefinitions = {};
for (const id of [...kept].sort()) {
  iconDefinitions[id] = { iconPath: `./svg/${id}_dark.svg` };
  iconDefinitions[`${id}_light`] = { iconPath: `./svg/${id}.svg` };
}

const theme = {
  hidesExplorerArrows: false,
  iconDefinitions,
  file: "file",
  folder: "folder",
  folderExpanded: "folder",
  rootFolder: "folder",
  rootFolderExpanded: "folder",
  fileExtensions: variant(EXTENSIONS, ""),
  fileNames: variant(FILE_NAMES, ""),
  languageIds: variant(LANGUAGE_IDS, ""),
  ...folderOf(""),
  light: {
    file: "file_light",
    folder: "folder_light",
    folderExpanded: "folder_light",
    rootFolder: "folder_light",
    rootFolderExpanded: "folder_light",
    fileExtensions: variant(EXTENSIONS, "_light"),
    fileNames: variant(FILE_NAMES, "_light"),
    languageIds: variant(LANGUAGE_IDS, "_light"),
    ...folderOf("_light"),
  },
};
// VS Code matches fileNames case-insensitively only for lower-case keys.
for (const t of [theme, theme.light]) t.fileNames = Object.fromEntries(Object.entries(t.fileNames).map(([k, v]) => [k.toLowerCase(), v]));

await writeFile(path.join(OUT, "vsidea-icon-theme.json"), JSON.stringify(theme, null, 2) + "\n");
console.log(`kept ${kept.size} icons; skipped ${skipped.length}:`);
for (const s of skipped.sort()) console.log("  - " + s);
