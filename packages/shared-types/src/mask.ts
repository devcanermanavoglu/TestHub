const SENSITIVE_KEY = /(pass(word)?|secret|token|api[-_]?key|authorization|cookie|session|private[-_]?key|client[-_]?secret|credential)/i;
export const MASK = '••••••';

export function isSensitiveKey(key: string): boolean {
  return SENSITIVE_KEY.test(key);
}

/** Replace every occurrence of known secret values in free text. */
export function maskSecrets(text: string, secrets: readonly string[]): string {
  let out = text;
  for (const s of secrets) {
    if (s && s.length >= 3) out = out.split(s).join(MASK);
  }
  return out;
}

/** Deep-mask object values whose key looks sensitive, plus any known secret values. */
export function maskDeep<T>(value: T, secrets: readonly string[] = []): T {
  const walk = (v: unknown, key?: string): unknown => {
    if (typeof v === 'string') {
      if (key && isSensitiveKey(key)) return MASK;
      // JSON request/response bodies arrive as strings: mask sensitive keys inside them too (e.g. {"token": "…"}).
      if (/^\s*[[{]/.test(v)) {
        try {
          const parsed: unknown = JSON.parse(v);
          return maskSecrets(JSON.stringify(walk(parsed), null, v.includes('\n') ? 2 : undefined), secrets);
        } catch {
          /* not JSON */
        }
      }
      return maskSecrets(v, secrets);
    }
    if (Array.isArray(v)) {
      // Postman header/variable shape: [{key, value}]
      return v.map((x) =>
        x && typeof x === 'object' && 'key' in x && 'value' in x && isSensitiveKey(String((x as { key: unknown }).key))
          ? { ...(x as object), value: MASK }
          : walk(x),
      );
    }
    if (v && typeof v === 'object') {
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    }
    return v;
  };
  return walk(value) as T;
}

/**
 * Inverse of maskDeep for edits: wherever `incoming` still holds MASK, put back the value from `original`
 * at the same place, so saving a masked form never overwrites a secret with the mask.
 * Arrays of `{ key }` objects (Postman headers) are matched by key, other arrays by index.
 */
export function unmaskDeep<T>(incoming: T, original: unknown): T {
  const walk = (v: unknown, o: unknown): unknown => {
    if (v === MASK) return typeof o === 'string' ? o : v;
    if (typeof v === 'string') {
      if (!v.includes(MASK) || typeof o !== 'string' || !/^\s*[[{]/.test(v)) return v;
      try {
        return JSON.stringify(walk(JSON.parse(v), JSON.parse(o)), null, /\n/.test(v) ? 2 : undefined);
      } catch {
        return v;
      }
    }
    if (Array.isArray(v)) {
      const oa = Array.isArray(o) ? o : [];
      return v.map((x, i) => {
        const k = x && typeof x === 'object' && 'key' in x ? (x as { key: unknown }).key : undefined;
        return walk(x, k !== undefined ? oa.find((y) => y && typeof y === 'object' && (y as { key?: unknown }).key === k) : oa[i]);
      });
    }
    if (v && typeof v === 'object') {
      const oo = o && typeof o === 'object' ? (o as Record<string, unknown>) : {};
      return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, oo[k])]));
    }
    return v;
  };
  return walk(incoming, original) as T;
}
