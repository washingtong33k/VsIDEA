import * as path from "path";

/** Minimal glob: `**`, `*`, `?` and `{a,b}`. */
export function matchGlob(glob: string, file: string): boolean {
  const alternatives = /\{([^}]*)\}/.exec(glob);
  if (alternatives) {
    return alternatives[1]!
      .split(",")
      .some((alt) => matchGlob(glob.slice(0, alternatives.index) + alt + glob.slice(alternatives.index + alternatives[0].length), file));
  }
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob[i]!;
    if (ch === "*" && glob[i + 1] === "*") {
      re += glob[i + 2] === "/" ? "(?:.*/)?" : ".*";
      i += glob[i + 2] === "/" ? 2 : 1;
    } else if (ch === "*") re += "[^/]*";
    else if (ch === "?") re += "[^/]";
    else re += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
  }
  return new RegExp(`^${re}$`).test(file.split(path.sep).join("/"));
}
