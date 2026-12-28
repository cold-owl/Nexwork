/**
 * Automated API route discovery helper for Express (`server.ts`, `server/*.ts`)
 * and Cloudflare Workers (`workers/src/*.ts`).
 *
 * Used by `src/lib/apiEndpointRegistry.test.ts` to verify that
 * `API_ENDPOINT_REGISTRY` accurately reflects actual runtime handlers without
 * missing routes, stale claims, or method/runtime drift.
 */
import fs from 'node:fs';
import path from 'node:path';

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'ANY';

export interface DiscoveredRoute {
  method: HttpMethod;
  path: string;
  source: string;
  isPrefix?: boolean;
}

const HTTP_METHODS = new Set<string>(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'ALL', 'ANY']);

/**
 * Normalizes Express `:param` and regex capture groups `([^/]+)` to `:param`.
 */
export function normalizeRoutePath(raw: string): string {
  let p = raw.trim();
  p = p.replace(/^\^/, '').replace(/\$$/, '');
  p = p.replace(/\\\//g, '/');
  // Normalize optional trailing sub-path groups like (?:\/(.*))? or (\/.*)? to /*
  p = p.replace(/\(\?:\/\([^)]*\)\)\?/g, '/*');
  p = p.replace(/\(\/\.\*\)\?/g, '/*');
  p = p.replace(/\(\[\^\/\]\+\)/g, ':param');
  p = p.replace(/\(\[\^\\\/\]\+\)/g, ':param');
  p = p.replace(/\\d\+/g, ':param');
  p = p.replace(/\(\?:[^)]+\)/g, ':param');
  // Replace Express named params :foo with :param for structural matching
  p = p.replace(/:[A-Za-z_][A-Za-z0-9_]*/g, ':param');
  // Collapse redundant slashes
  p = p.replace(/\/{2,}/g, '/');
  if (p.length > 1 && p.endsWith('/')) {
    p = p.slice(0, -1);
  }
  return p;
}

/**
 * Expands simple regex alternations like `(a|b)` inside a normalized route string
 * into concrete route strings.
 */
function expandAlternations(raw: string): string[] {
  const m = /\(([^()|]+(?:\|[^()|]+)+)\)/.exec(raw);
  if (!m) return [raw];
  const prefix = raw.slice(0, m.index);
  const suffix = raw.slice(m.index + m[0].length);
  const alts = m[1].split('|').map((a) => a.trim()).filter(Boolean);
  const results: string[] = [];
  for (const alt of alts) {
    results.push(...expandAlternations(`${prefix}${alt}${suffix}`));
  }
  return results;
}

function normalizeMethod(m: string): HttpMethod {
  const upper = m.toUpperCase();
  if (upper === 'ALL' || !HTTP_METHODS.has(upper)) return 'ANY';
  return upper as HttpMethod;
}

function addRoute(
  map: Map<string, DiscoveredRoute>,
  method: HttpMethod,
  rawPath: string,
  source: string,
  isPrefix = false,
) {
  const cleaned = normalizeRoutePath(rawPath);
  if (!cleaned.startsWith('/api')) return;
  const key = `${method} ${cleaned}${isPrefix ? '*' : ''}`;
  if (!map.has(key)) {
    map.set(key, { method, path: cleaned, source, ...(isPrefix ? { isPrefix: true } : {}) });
  }
}

/**
 * Discovers all route handlers declared via `app.<method>(...)` across
 * `server.ts` and `server/*.ts` (excluding test files).
 */
export function discoverExpressRoutes(rootDir = process.cwd()): DiscoveredRoute[] {
  const map = new Map<string, DiscoveredRoute>();
  const serverDir = path.join(rootDir, 'server');
  const files = ['server.ts'];
  if (fs.existsSync(serverDir)) {
    for (const entry of fs.readdirSync(serverDir)) {
      if (entry.endsWith('.ts') && !entry.endsWith('.test.ts')) {
        files.push(path.join('server', entry));
      }
    }
  }

  for (const rel of files) {
    const abs = path.join(rootDir, rel);
    if (!fs.existsSync(abs)) continue;
    const src = fs.readFileSync(abs, 'utf8');

    // Resolve simple string constants (e.g. REALTIME_STATUS_PATH)
    const stringConsts = new Map<string, string>();
    for (const m of src.matchAll(/\bconst\s+([A-Z0-9_]+)\s*=\s*['"](\/api[^'"]*)['"]/g)) {
      stringConsts.set(m[1], m[2]);
    }
    // Well-known shared realtime route constants imported from src/lib/nocturneRealtime.ts
    stringConsts.set('NOCTURNE_REALTIME_STATUS_PATH', '/api/realtime/status');
    stringConsts.set('NOCTURNE_REALTIME_TICKET_PATH', '/api/realtime/ticket');
    stringConsts.set('REALTIME_STATUS_ENDPOINT', '/api/realtime/status');
    stringConsts.set('REALTIME_TICKET_ENDPOINT', '/api/realtime/ticket');

    // app.get('/api/...', ...)
    for (const m of src.matchAll(/\bapp\.(get|post|put|patch|delete|all)\(\s*['"](\/api[^'"]*)['"]/g)) {
      addRoute(map, normalizeMethod(m[1]), m[2], rel);
    }

    // app.get(['/api/a', '/api/b'], ...)
    for (const m of src.matchAll(/\bapp\.(get|post|put|patch|delete|all)\(\s*\[([^\]]+)\]/g)) {
      const method = normalizeMethod(m[1]);
      for (const item of m[2].matchAll(/['"](\/api[^'"]*)['"]/g)) {
        addRoute(map, method, item[1], rel);
      }
    }

    // app.get(CONSTANT_NAME, ...)
    for (const m of src.matchAll(/\bapp\.(get|post|put|patch|delete|all)\(\s*([A-Z0-9_]+)\s*,/g)) {
      const resolved = stringConsts.get(m[2]);
      if (resolved) addRoute(map, normalizeMethod(m[1]), resolved, rel);
    }

    // app.use('/api/prefix', ...) / app.use(['/api/a', '/api/b'], ...)
    for (const m of src.matchAll(/\bapp\.use\(\s*'(\/api[^']*)'\s*,/g)) {
      addRoute(map, 'ANY', m[1], rel, true);
    }
    for (const m of src.matchAll(/\bapp\.use\(\s*\[([^\]]+)\]\s*,/g)) {
      for (const item of m[1].matchAll(/['"](\/api[^'"]*)['"]/g)) {
        addRoute(map, 'ANY', item[1], rel, true);
      }
    }
  }

  // Also explicitly inspect imported realtime constants from src/lib/nocturneRealtime.ts if used
  const realtimeShared = path.join(rootDir, 'src/lib/nocturneRealtime.ts');
  if (fs.existsSync(realtimeShared)) {
    const rtSrc = fs.readFileSync(realtimeShared, 'utf8');
    const serverSrc = fs.readFileSync(path.join(rootDir, 'server.ts'), 'utf8');
    for (const m of rtSrc.matchAll(/export const ([A-Z0-9_]+)\s*=\s*['"](\/api[^'"]*)['"]/g)) {
      const constName = m[1];
      const constPath = m[2];
      if (serverSrc.includes(constName)) {
        if (constPath.endsWith('/ticket')) addRoute(map, 'POST', constPath, 'server.ts');
        else addRoute(map, 'GET', constPath, 'server.ts');
      }
    }
  }

  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

function extractMethodsFromCondition(cond: string): HttpMethod[] {
  const methods = new Set<HttpMethod>();
  for (const m of cond.matchAll(/method\s*===\s*['"]([A-Z]+)['"]/g)) {
    methods.add(normalizeMethod(m[1]));
  }
  for (const m of cond.matchAll(/\[([^\]]+)\]\.includes\(\s*method\s*\)/g)) {
    for (const item of m[1].matchAll(/['"]([A-Z]+)['"]/g)) {
      methods.add(normalizeMethod(item[1]));
    }
  }
  return methods.size > 0 ? [...methods] : ['ANY'];
}

/**
 * Extracts a JS regex literal starting at `startIndex` (which must point to `/`),
 * properly handling escaped chars (`\/`) and character classes (`[^/]`).
 */
function readRegexLiteral(src: string, startIndex: number): string | null {
  if (src[startIndex] !== '/') return null;
  let inClass = false;
  let escaped = false;
  for (let i = startIndex + 1; i < src.length; i += 1) {
    const ch = src[i];
    if (ch === '\n') return null;
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === '\\') {
      escaped = true;
      continue;
    }
    if (ch === '[' && !inClass) {
      inClass = true;
      continue;
    }
    if (ch === ']' && inClass) {
      inClass = false;
      continue;
    }
    if (ch === '/' && !inClass) {
      return src.slice(startIndex + 1, i);
    }
  }
  return null;
}

/**
 * Discovers all route handlers declared in `workers/src/*.ts` (excluding test files).
 * Recognizes exact `pathname === '/api/...'`, `matchPath(pathname, /^\/api\/...$/)`,
 * inline regex `.exec(pathname)` / `.match(pathname)`, and `if (matchVar && method === '...')`
 * patterns.
 */
export function discoverWorkerRoutes(rootDir = process.cwd()): DiscoveredRoute[] {
  const map = new Map<string, DiscoveredRoute>();
  const workerDir = path.join(rootDir, 'workers/src');
  if (!fs.existsSync(workerDir)) return [];

  const sharedRealtimeConsts = new Map<string, string>();
  const realtimeShared = path.join(rootDir, 'src/lib/nocturneRealtime.ts');
  if (fs.existsSync(realtimeShared)) {
    const rtSrc = fs.readFileSync(realtimeShared, 'utf8');
    for (const m of rtSrc.matchAll(/export const ([A-Z0-9_]+)\s*=\s*['"](\/api[^'"]*)['"]/g)) {
      sharedRealtimeConsts.set(m[1], m[2]);
    }
  }

  const files = fs
    .readdirSync(workerDir)
    .filter((f) => f.endsWith('.ts') && !f.endsWith('.test.ts'))
    .sort();

  for (const entry of files) {
    const rel = path.join('workers/src', entry);
    const src = fs.readFileSync(path.join(workerDir, entry), 'utf8');

    // Collect local string constants pointing to /api/...
    const stringConsts = new Map<string, string>(sharedRealtimeConsts);
    for (const m of src.matchAll(/\bconst\s+([A-Z0-9_]+)\s*=\s*['"](\/api[^'"]*)['"]/g)) {
      stringConsts.set(m[1], m[2]);
    }

    // Collect regex match variables handling character classes like [^/]+
    const matchVars = new Map<string, string[]>();
    const addVar = (name: string, rawRegex: string) => {
      const cleaned = rawRegex.replace(/\\\//g, '/');
      if (!cleaned.includes('/api')) return;
      const expanded = expandAlternations(cleaned);
      matchVars.set(name, expanded);
    };

    for (const m of src.matchAll(/\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?:matchPath\(\s*pathname\s*,\s*|pathname\.match\(\s*)/g)) {
      const slashIdx = m.index! + m[0].length;
      const lit = readRegexLiteral(src, slashIdx);
      if (lit) addVar(m[1], lit);
    }
    for (const m of src.matchAll(/\bconst\s+([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(?=\/\^?\\\/api)/g)) {
      const slashIdx = m.index! + m[0].length;
      const lit = readRegexLiteral(src, slashIdx);
      if (lit && src.slice(slashIdx + lit.length + 2, slashIdx + lit.length + 20).includes('.exec(')) {
        addVar(m[1], lit);
      }
    }

    // Scan `if (...)` conditions across the file for pathname comparisons and matchVar checks
    const lines = src.split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const windowText = line.includes('if (') ? lines.slice(i, i + 4).join(' ') : line;

      if (line.includes('pathname ===')) {
        for (const m of line.matchAll(/pathname\s*===\s*['"](\/api[^'"]*)['"]/g)) {
          const p = m[1];
          const condSnippet = windowText.slice(0, 260);
          const methods = extractMethodsFromCondition(condSnippet);
          for (const method of methods) {
            addRoute(map, method, p, rel);
          }
        }
        for (const m of line.matchAll(/pathname\s*===\s*([A-Z0-9_]+)/g)) {
          const resolved = stringConsts.get(m[1]);
          if (!resolved) continue;
          const condSnippet = windowText.slice(0, 260);
          const methods = extractMethodsFromCondition(condSnippet);
          for (const method of methods) {
            addRoute(map, method, resolved, rel);
          }
        }
      }

      if (line.includes('if (')) {
        for (const [varName, paths] of matchVars.entries()) {
          const varRe = new RegExp(`\\bif\\s*\\(\\s*${varName}\\b`);
          if (varRe.test(line)) {
            const condSnippet = windowText.slice(0, 240);
            const methods = extractMethodsFromCondition(condSnippet);
            for (const rawPath of paths) {
              for (const method of methods) {
                addRoute(map, method, rawPath, rel);
              }
            }
          }
        }
      }
    }
  }

  return [...map.values()].sort((a, b) => a.path.localeCompare(b.path) || a.method.localeCompare(b.method));
}

/**
 * Checks if a registry entry (`method`, `path`) covers a discovered route.
 */
export function registryEntryMatchesRoute(
  entry: { method: HttpMethod; path: string },
  route: { method: HttpMethod; path: string; isPrefix?: boolean },
): boolean {
  if (entry.method !== 'ANY' && route.method !== 'ANY' && entry.method !== route.method) {
    return false;
  }
  const ep = normalizeRoutePath(entry.path);
  const rp = normalizeRoutePath(route.path);
  if (ep.endsWith('/*')) {
    const prefix = ep.slice(0, -1); // keep trailing '/'
    const base = ep.slice(0, -2);
    return rp === base || rp.startsWith(prefix);
  }
  if (route.isPrefix) {
    return ep === rp || ep.startsWith(`${rp}/`);
  }
  return ep === rp;
}
