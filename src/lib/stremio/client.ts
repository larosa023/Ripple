import { getBlob, pruneBlobs, putBlob } from '../blobs';
import { getJson } from './http';
import type {
  CatalogDef,
  InstalledAddon,
  Manifest,
  MetaDetail,
  MetaPreview,
  ResourceDef,
  SourcedStream,
  Stream,
  Subtitle,
} from './types';

// ---------- URLs ----------

/** Accepts stremio://, bare base URLs, or full manifest URLs. */
export function normalizeManifestUrl(input: string): string {
  let url = input.trim();
  if (url.startsWith('stremio://')) url = 'https://' + url.slice('stremio://'.length);
  if (!/^https?:\/\//i.test(url)) url = 'https://' + url;
  url = url.replace(/\/+$/, '');
  if (!url.endsWith('/manifest.json')) url += '/manifest.json';
  return url;
}

export function baseUrl(transportUrl: string): string {
  return transportUrl.replace(/\/manifest\.json$/, '');
}

export function configureUrl(addon: InstalledAddon): string {
  return baseUrl(addon.transportUrl) + '/configure';
}

function extraString(extra?: Record<string, string | number | undefined>): string {
  if (!extra) return '';
  const parts = Object.entries(extra)
    .filter(([, v]) => v !== undefined && v !== '')
    .map(([k, v]) => `${k}=${encodeURIComponent(String(v))}`);
  return parts.length ? '/' + parts.join('&') : '';
}

function resourceUrl(
  addon: InstalledAddon,
  resource: string,
  type: string,
  id: string,
  extra?: Record<string, string | number | undefined>,
): string {
  return `${baseUrl(addon.transportUrl)}/${resource}/${encodeURIComponent(type)}/${encodeURIComponent(id)}${extraString(extra)}.json`;
}

// ---------- Cache (TTL + in-flight de-duplication) ----------

const cache = new Map<string, { at: number; ttl: number; value: Promise<unknown> }>();
const CACHE_MAX = 600;
/** Keeps the in-memory cache from growing for the whole session: drops expired answers, then the oldest. */
function trimCache() {
  if (cache.size <= CACHE_MAX) return;
  const now = Date.now();
  for (const [k, v] of cache) if (now - v.at >= v.ttl) cache.delete(k);
  const extra = cache.size - Math.round(CACHE_MAX * 0.8);
  if (extra > 0) [...cache.keys()].slice(0, extra).forEach((k) => cache.delete(k)); // Map keeps insertion order: oldest first
}

function cached<T>(key: string, ttlMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as Promise<T>;
  const value = load().catch((e) => {
    cache.delete(key); // never cache failures
    throw e;
  });
  cache.set(key, { at: Date.now(), ttl: ttlMs, value });
  trimCache();
  return value;
}

export function clearCache(alsoSaved = false) {
  cache.clear();
  if (alsoSaved) void pruneBlobs(DISK_PREFIX, -1);
}

/**
 * Like `cached`, but also keeps the answer on disk. On the next launch the saved copy is shown
 * instantly (if it's younger than `maxStaleMs`) while a fresh copy loads in the background for
 * next time. That's what makes Home and title pages appear immediately.
 */
function persisted<T>(key: string, ttlMs: number, maxStaleMs: number, load: () => Promise<T>): Promise<T> {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.at < hit.ttl) return hit.value as Promise<T>;
  const diskKey = DISK_PREFIX + key;
  const fetchAndStore = () =>
    load().then((v) => {
      void putBlob(diskKey, { at: Date.now(), v });
      return v;
    });
  const value = getBlob<{ at: number; v: T }>(diskKey)
    .catch(() => undefined)
    .then((saved) => {
      if (saved && Date.now() - saved.at < maxStaleMs) {
        // Show the saved copy now; refresh quietly (a failure just keeps the saved copy).
        fetchAndStore()
          .then((v) => cache.set(key, { at: Date.now(), ttl: ttlMs, value: Promise.resolve(v) }))
          .catch(() => {});
        return saved.v;
      }
      return fetchAndStore();
    })
    .catch((e) => {
      cache.delete(key); // never cache failures
      throw e;
    });
  cache.set(key, { at: Date.now(), ttl: ttlMs, value });
  trimCache();
  return value;
}

const DISK_PREFIX = 'http:';
// Forget saved answers older than a week.
setTimeout(() => void pruneBlobs(DISK_PREFIX, 7 * 86_400_000), 15_000);

let requestTimeout = 12000;
export function setRequestTimeout(ms: number) {
  requestTimeout = ms;
}

// ---------- Capability checks ----------

function resourceDef(manifest: Manifest, name: string): ResourceDef | null {
  for (const r of manifest.resources ?? []) {
    if (typeof r === 'string' && r === name) return { name };
    if (typeof r === 'object' && r.name === name) return r;
  }
  return null;
}

export function supports(addon: InstalledAddon, resource: string, type: string, id?: string): boolean {
  const def = resourceDef(addon.manifest, resource);
  if (!def) return false;
  const types = def.types ?? addon.manifest.types ?? [];
  if (!types.includes(type)) return false;
  const prefixes = def.idPrefixes ?? addon.manifest.idPrefixes;
  if (id && prefixes && prefixes.length) return prefixes.some((p) => id.startsWith(p));
  return true;
}

export function catalogExtras(c: CatalogDef): { name: string; isRequired: boolean; options?: string[] }[] {
  if (c.extra) return c.extra.map((e) => ({ name: e.name, isRequired: !!e.isRequired, options: e.options }));
  const req = new Set(c.extraRequired ?? []);
  return (c.extraSupported ?? []).map((name) => ({ name, isRequired: req.has(name) }));
}

/** Catalogs that can be shown as a plain home row (no required extras). */
export function isBoardCatalog(c: CatalogDef): boolean {
  return !catalogExtras(c).some((e) => e.isRequired);
}

export function supportsSearch(c: CatalogDef): boolean {
  return catalogExtras(c).some((e) => e.name === 'search');
}

// ---------- Requests ----------

export function fetchManifest(url: string): Promise<Manifest> {
  return getJson<Manifest>(url, requestTimeout).then((m) => {
    if (!m || !m.id || !m.name) throw new Error('That URL did not return a valid Stremio manifest.');
    m.catalogs ??= [];
    m.resources ??= [];
    m.types ??= [];
    return m;
  });
}

export function getCatalog(
  addon: InstalledAddon,
  type: string,
  id: string,
  extra?: Record<string, string | number | undefined>,
): Promise<MetaPreview[]> {
  const url = resourceUrl(addon, 'catalog', type, id, extra);
  // Search results aren't worth keeping on disk; board and genre lists are.
  const keep = extra?.search ? cached : (k: string, t: number, l: () => Promise<MetaPreview[]>) => persisted(k, t, 12 * 3600_000, l);
  return keep(url, 10 * 60_000, () =>
    getJson<{ metas?: MetaPreview[] }>(url, requestTimeout).then((r) =>
      uniqueBy((Array.isArray(r.metas) ? r.metas : []).filter((m) => m && typeof m.id === 'string' && m.id), (m) => m.id),
    ),
  );
}

/** True when this catalog is already in memory, so showing it costs nothing (no request). */
export function hasCatalog(
  addon: InstalledAddon,
  type: string,
  id: string,
  extra?: Record<string, string | number | undefined>,
): boolean {
  return cache.has(resourceUrl(addon, 'catalog', type, id, extra));
}

/** Addons sometimes repeat items; lists are keyed by id, so drop repeats where data comes in. */
export function uniqueBy<T>(list: T[], key: (x: T) => string): T[] {
  const seen = new Set<string>();
  return list.filter((x) => {
    const k = key(x);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
}

/** First enabled addon that can resolve the meta wins (addon order = priority). */
/** `fresh`: skip the saved copy (for checks that must see the latest episode list). */
export async function getMeta(addons: InstalledAddon[], type: string, id: string, fresh = false): Promise<MetaDetail> {
  const candidates = addons.filter((a) => a.enabled && supports(a, 'meta', type, id));
  let lastErr: unknown = new Error('No installed addon can show details for this item.');
  for (const a of candidates) {
    const url = resourceUrl(a, 'meta', type, id);
    try {
      const meta = await persisted(url, fresh ? 0 : 30 * 60_000, fresh ? 0 : 6 * 3600_000, () =>
        getJson<{ meta?: MetaDetail }>(url, requestTimeout).then((r) => {
          if (!r.meta) throw new Error('Empty meta');
          const m = r.meta;
          if (Array.isArray(m.videos)) m.videos = uniqueBy(m.videos.filter((v) => v && typeof v.id === 'string'), (v) => v.id);
          return m;
        }),
      );
      return meta;
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr;
}

/**
 * Queries every stream addon in parallel and reports results as each one
 * answers, so fast addons show up immediately instead of waiting on slow ones.
 */
export function getStreams(
  addons: InstalledAddon[],
  type: string,
  id: string,
  onUpdate: (streams: SourcedStream[], pending: number, errors: string[]) => void,
): Promise<void> {
  const sources = addons.filter((a) => a.enabled && supports(a, 'stream', type, id));
  const all: SourcedStream[] = [];
  const errors: string[] = [];
  let pending = sources.length;
  onUpdate([], pending, errors);

  return Promise.all(
    sources.map(async (a) => {
      const url = resourceUrl(a, 'stream', type, id);
      try {
        const streams = await cached(url, 2 * 60_000, () =>
          getJson<{ streams?: Stream[] }>(url, requestTimeout).then((r) => r.streams ?? []),
        );
        all.push(...streams.map((s) => ({ ...s, addonName: a.manifest.name, addonId: a.manifest.id })));
      } catch (e) {
        errors.push(`${a.manifest.name}: ${(e as Error).message}`);
      } finally {
        pending--;
        onUpdate([...all], pending, [...errors]);
      }
    }),
  ).then(() => undefined);
}

/** Details of the file being played, which subtitle addons use to rank their matches. */
export interface SubtitleHints {
  filename?: string;
  videoSize?: number;
  videoHash?: string;
}

/**
 * One request per subtitle addon, so a slow addon (some check a dozen sources) never holds up
 * the fast ones. Subtitle addons get longer than the usual timeout.
 */
export function subtitleRequests(
  addons: InstalledAddon[],
  type: string,
  id: string,
  hints?: SubtitleHints,
): { addon: string; list: Promise<(Subtitle & { addon: string })[]> }[] {
  const extra = hints ? { videoHash: hints.videoHash, videoSize: hints.videoSize, filename: hints.filename } : undefined;
  return addons
    .filter((a) => a.enabled && supports(a, 'subtitles', type, id))
    .map((a) => {
      const url = resourceUrl(a, 'subtitles', type, id, extra);
      const list = cached(url, 30 * 60_000, () =>
        getJson<{ subtitles?: Subtitle[] }>(url, Math.max(requestTimeout, 30_000)).then((r) => r.subtitles ?? []),
      ).then((l) => (Array.isArray(l) ? l : []).filter((s) => s?.url).map((s) => ({ ...s, addon: a.manifest.name })));
      return { addon: a.manifest.name, list };
    });
}

/** Subtitles from every subtitle addon, each tagged with the addon it came from. */
export async function getSubtitles(addons: InstalledAddon[], type: string, id: string): Promise<(Subtitle & { addon: string })[]> {
  const sources = addons.filter((a) => a.enabled && supports(a, 'subtitles', type, id));
  const results = await Promise.allSettled(
    sources.map((a) => {
      const url = resourceUrl(a, 'subtitles', type, id);
      return cached(url, 30 * 60_000, () =>
        getJson<{ subtitles?: Subtitle[] }>(url, requestTimeout).then((r) => r.subtitles ?? []),
      ).then((list) => list.map((s) => ({ ...s, addon: a.manifest.name })));
    }),
  );
  return results.flatMap((r) => (r.status === 'fulfilled' ? r.value : []));
}

export interface DirectoryAddon {
  transportUrl: string;
  manifest: Manifest;
}

/**
 * Addons listed by an addon catalog (Stremio's "Official" and "Community" lists come from
 * Cinemeta this way). Kept on disk for a day.
 */
export function getAddonCatalog(transportUrl: string, type: string, id: string): Promise<DirectoryAddon[]> {
  const url = `${baseUrl(transportUrl)}/addon_catalog/${encodeURIComponent(type)}/${encodeURIComponent(id)}.json`;
  return persisted(url, 60 * 60_000, 24 * 3600_000, () =>
    getJson<{ addons?: { transportUrl?: string; manifest?: Manifest }[] }>(url, requestTimeout).then((r) =>
      uniqueBy(
        (r.addons ?? []).filter((a): a is DirectoryAddon => !!a?.transportUrl && !!a.manifest?.id && !!a.manifest.name),
        (a) => a.transportUrl,
      ),
    ),
  );
}
