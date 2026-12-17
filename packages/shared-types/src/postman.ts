
/** Minimal Postman Collection v2.1 shapes (only what we touch). */
export interface PmEvent {
  listen: 'prerequest' | 'test' | string;
  script?: { type?: string; exec?: string[] | string };
}
export interface PmItem {
  id?: string;
  name: string;
  item?: PmItem[];
  request?: PmRequest | string;
  event?: PmEvent[];
  [k: string]: unknown;
}
export interface PmRequest {
  method?: string;
  url?: string | { raw?: string; [k: string]: unknown };
  header?: { key: string; value: string; disabled?: boolean }[];
  body?: { mode?: string; raw?: string; [k: string]: unknown };
  [k: string]: unknown;
}
export interface PmCollection {
  info: { name: string; schema?: string; description?: string; _postman_id?: string };
  item: PmItem[];
  event?: PmEvent[];
  variable?: { key: string; value?: unknown }[];
  [k: string]: unknown;
}

export interface FlatItem {
  itemId: string;
  parentItemId: string | null;
  isFolder: boolean;
  name: string;
  method: string | null;
  url: string | null;
  order: number;
  folderPath: string[];
  setsVariables: string[];
  usesVariables: string[];
  dependsOn: string[];
}

export class PostmanFormatError extends Error {}

export function assertCollection(json: unknown): PmCollection {
  const c = json as PmCollection;
  if (!c || typeof c !== 'object' || !c.info || !Array.isArray(c.item)) {
    throw new PostmanFormatError('Not a Postman collection: missing "info" or "item"');
  }
  if (c.info.schema && !c.info.schema.includes('v2.1') && !c.info.schema.includes('v2.0')) {
    throw new PostmanFormatError(`Unsupported collection schema ${c.info.schema}; export as Collection v2.1`);
  }
  return c;
}

/** Give every item a stable id so selection survives re-imports of the same JSON. Mutates. */
export function ensureItemIds(c: PmCollection): PmCollection {
  const walk = (items: PmItem[]) => {
    for (const it of items) {
      if (!it.id) it.id = globalThis.crypto.randomUUID();
      if (it.item) walk(it.item);
    }
  };
  walk(c.item);
  return c;
}

const scriptText = (events: PmEvent[] | undefined, listen?: string) =>
  (events ?? [])
    .filter((e) => !listen || e.listen === listen)
    .map((e) => (Array.isArray(e.script?.exec) ? e.script!.exec.join('\n') : (e.script?.exec ?? '')))
    .join('\n');

const SET_RE = /pm\.(?:environment|collectionVariables|globals|variables)\.set\(\s*['"`]([\w.-]+)['"`]/g;
const SET_LEGACY_RE = /postman\.set(?:Environment|Global)Variable\(\s*['"`]([\w.-]+)['"`]/g;
const USE_RE = /\{\{\s*([\w.-]+)\s*\}\}/g;
const GET_RE = /pm\.(?:environment|collectionVariables|globals|variables)\.get\(\s*['"`]([\w.-]+)['"`]/g;

const matches = (re: RegExp, text: string) => [...text.matchAll(re)].map((m) => m[1]!);

export const requestUrl = (r: PmRequest): string | null =>
  typeof r.url === 'string' ? r.url : (r.url?.raw ?? null);

/**
 * Flattens a collection into folders + requests and infers request dependencies:
 * request B depends on A when B uses a variable that A's scripts set (and A runs before B).
 */
export function flattenCollection(c: PmCollection, envKeys: Iterable<string> = []): FlatItem[] {
  const out: FlatItem[] = [];
  let order = 0;
  const walk = (items: PmItem[], parent: PmItem | null, path: string[]) => {
    for (const it of items) {
      const isFolder = Array.isArray(it.item);
      const req = typeof it.request === 'string' ? { url: it.request, method: 'GET' } : it.request;
      let sets: string[] = [];
      let uses: string[] = [];
      if (!isFolder && req) {
        const scripts = scriptText(it.event);
        sets = [...new Set([...matches(SET_RE, scripts), ...matches(SET_LEGACY_RE, scripts)])];
        const reqText = JSON.stringify({ url: req.url, header: req.header, body: req.body, auth: req['auth'] });
        uses = [...new Set([...matches(USE_RE, reqText), ...matches(GET_RE, scriptText(it.event, 'prerequest'))])];
      }
      out.push({
        itemId: it.id ?? `${path.join('/')}/${it.name}`,
        parentItemId: parent?.id ?? null,
        isFolder,
        name: it.name,
        method: isFolder ? null : (req?.method ?? 'GET').toUpperCase(),
        url: isFolder || !req ? null : requestUrl(req),
        order: order++,
        folderPath: path,
        setsVariables: sets,
        usesVariables: uses,
        dependsOn: [],
      });
      if (isFolder) walk(it.item!, it, [...path, it.name]);
    }
  };
  walk(c.item, null, []);

  // Statically-defined variables never create a dependency.
  const staticVars = new Set([...(c.variable ?? []).map((v) => v.key), ...envKeys]);
  const requests = out.filter((i) => !i.isFolder);
  requests.forEach((r, idx) => {
    for (const v of r.usesVariables) {
      if (staticVars.has(v)) continue;
      // Nearest earlier request that sets it.
      for (let j = idx - 1; j >= 0; j--) {
        if (requests[j]!.setsVariables.includes(v)) {
          if (!r.dependsOn.includes(requests[j]!.itemId)) r.dependsOn.push(requests[j]!.itemId);
          break;
        }
      }
    }
  });
  return out;
}

/**
 * Returns a copy of the collection that only contains the selected items (requests or folders),
 * keeping collection-level and ancestor-folder scripts, auth and variables intact.
 */
export function pruneCollection(c: PmCollection, selected: Iterable<string>): PmCollection {
  const sel = new Set(selected);
  if (sel.size === 0) return c;
  const prune = (items: PmItem[]): PmItem[] =>
    items.flatMap((it) => {
      if (it.id && sel.has(it.id)) return [it];
      if (Array.isArray(it.item)) {
        const kept = prune(it.item);
        return kept.length ? [{ ...it, item: kept }] : [];
      }
      return [];
    });
  return { ...c, item: prune(c.item) };
}

/** Explain unmet dependencies for a selection (requests that set variables the selection needs). */
export function dependencyWarnings(flat: FlatItem[], selected: Iterable<string>): string[] {
  const sel = new Set(selected);
  if (sel.size === 0) return [];
  const byId = new Map(flat.map((f) => [f.itemId, f]));
  // Expand folders into their requests.
  const included = new Set<string>();
  const add = (id: string) => {
    included.add(id);
    flat.filter((f) => f.parentItemId === id).forEach((f) => add(f.itemId));
  };
  sel.forEach(add);
  const warnings: string[] = [];
  for (const id of included) {
    const r = byId.get(id);
    if (!r || r.isFolder) continue;
    for (const dep of r.dependsOn) {
      if (!included.has(dep)) {
        const d = byId.get(dep);
        const vars = r.usesVariables.filter((v) => d?.setsVariables.includes(v));
        warnings.push(`"${r.name}" uses {{${vars.join('}}, {{')}}} which is set by "${d?.name ?? dep}" (not selected).`);
      }
    }
  }
  return warnings;
}

/** Postman environment export → key/value list. */
export function parsePostmanEnvironment(json: unknown): { name: string; values: { key: string; value: string; secret: boolean }[] } {
  const e = json as { name?: string; values?: { key: string; value?: unknown; type?: string; enabled?: boolean }[] };
  if (!e || !Array.isArray(e.values)) throw new PostmanFormatError('Not a Postman environment: missing "values"');
  return {
    name: e.name ?? 'Imported',
    values: e.values
      .filter((v) => v.key && v.enabled !== false)
      .map((v) => ({ key: v.key, value: v.value == null ? '' : String(v.value), secret: v.type === 'secret' })),
  };
}
