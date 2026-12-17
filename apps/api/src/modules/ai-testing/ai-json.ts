/**
 * Every complete object of the reply's "cases" array, parsed one by one: a reply cut off by the token limit
 * or with one malformed case still yields the good ones.
 */
export function extractCases(text: string): unknown[] {
  const start = text.indexOf('[', Math.max(0, text.indexOf('"cases"')));
  if (start < 0) return [];
  const out: unknown[] = [];
  let depth = 0;
  let from = -1;
  let inString = false;
  for (let i = start + 1; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (ch === '\\') i++;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === '{') {
      if (depth++ === 0) from = i;
    } else if (ch === '}' && depth > 0 && --depth === 0) {
      try {
        out.push(JSON.parse(text.slice(from, i + 1)));
      } catch {
        // skip a malformed case, keep the rest
      }
    } else if (ch === ']' && depth === 0) break;
  }
  return out;
}
