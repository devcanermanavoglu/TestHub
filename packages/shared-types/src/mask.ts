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
