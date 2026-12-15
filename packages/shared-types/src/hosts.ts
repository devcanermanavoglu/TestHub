/** Project target allowlist matching: "api.example.com", "*.example.com" (also matches example.com), "demo". */
export function hostAllowed(host: string, allow: readonly string[]): boolean {
  const h = host.toLowerCase().replace(/\.$/, '');
  return allow.some((raw) => {
    const a = raw.trim().toLowerCase();
    if (!a) return false;
    return a.startsWith('*.') ? h.endsWith(a.slice(1)) || h === a.slice(2) : h === a;
  });
}

export function urlHost(url: string): string | null {
  try {
    return new URL(url).hostname;
  } catch {
    return null;
  }
}
