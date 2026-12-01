/**
 * IDEA-style matching for Search Everywhere: a query matches a name when its characters
 * appear in order, preferring word starts (camel humps, after `_ - . /`), consecutive
 * runs and a match at the very start. Returns a score (higher is better) or null.
 */
export function fuzzyScore(query: string, target: string): number | null {
  if (!query) return 0;
  const q = query.toLowerCase();
  const t = target.toLowerCase();
  // Fast reject: every query character must occur in order.
  let pos = 0;
  for (const ch of q) {
    pos = t.indexOf(ch, pos);
    if (pos < 0) return null;
    pos++;
  }
  let score = 0;
  let ti = 0;
  let prevMatch = -2;
  for (let qi = 0; qi < q.length; qi++) {
    const ch = q[qi]!;
    // Prefer the next word start holding `ch`, if one comes before the plain next occurrence
    // would leave the rest unmatchable it falls back to the plain occurrence.
    let at = -1;
    for (let k = ti; k < t.length; k++) {
      if (t[k] === ch && isWordStart(target, k) && restMatches(q, qi + 1, t, k + 1)) {
        at = k;
        break;
      }
      if (t[k] === ch && k === prevMatch + 1) {
        at = k;
        break;
      }
    }
    if (at < 0) at = t.indexOf(ch, ti);
    if (at < 0) return null;
    if (at === prevMatch + 1) score += 5;
    if (isWordStart(target, at)) score += 8;
    if (at === 0) score += 10;
    if (query[qi] === target[at]) score += 1; // same case
    score -= Math.min(at - ti, 10) * 0.5; // gaps cost a little
    prevMatch = at;
    ti = at + 1;
  }
  if (t === q) score += 50;
  else if (t.startsWith(q)) score += 20;
  score -= target.length * 0.1;
  return score;
}

function restMatches(q: string, qi: number, t: string, from: number): boolean {
  let pos = from;
  for (let i = qi; i < q.length; i++) {
    pos = t.indexOf(q[i]!, pos);
    if (pos < 0) return false;
    pos++;
  }
  return true;
}

function isWordStart(s: string, i: number): boolean {
  if (i === 0) return true;
  const prev = s[i - 1]!;
  const cur = s[i]!;
  if (/[\s_\-./\\:]/.test(prev)) return true;
  return cur !== cur.toLowerCase() && prev === prev.toLowerCase();
}

/** `Foo.ts:12:3` → name + 1-based line/column, as IDEA accepts in Go to File. */
export function splitLineSuffix(query: string): { name: string; line?: number; col?: number } {
  const m = /^(.*?)(?::(\d+))?(?::(\d+))?$/.exec(query.trim());
  if (!m || !m[2]) return { name: query.trim() };
  return { name: m[1]!, line: Number(m[2]), col: m[3] ? Number(m[3]) : undefined };
}
