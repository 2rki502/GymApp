/**
 * Product lookup and search (Open Food Facts: ODbL data, no API key, so nothing secret ships
 * with the app).
 *
 * Barcode lookup pipeline:
 *   1. memory, then the device cache (IndexedDB): shown instantly, also offline;
 *   2. a cached product older than a week is still shown at once and refreshed in the
 *      background (stale-while-revalidate);
 *   3. otherwise one network request, shared by everyone asking for the same barcode at the
 *      same time, retried with exponential backoff and jitter on timeouts and server errors;
 *   4. the raw record is cached; "not found" is remembered for a day so a missing product
 *      isn't requested again on every scan.
 *
 * Search uses Open Food Facts' search service (search.openfoodfacts.org); the old
 * /cgi/search.pl endpoint now refuses anonymous requests.
 *
 * Every failure is reported as a distinct status so the UI can say what happened.
 */
import { fromOpenFoodFacts, OFF_FIELDS, productKey, rankByName, type FoodItem } from '@/domain/food';
import { idbProductStore, type CachedProduct, type ProductStore } from './productStore';

const BASE = 'https://world.openfoodfacts.org';
const SEARCH = 'https://search.openfoodfacts.org/search';

export type Failure = { status: 'busy' | 'offline' | 'timeout' | 'error' };
export type Origin = 'memory' | 'device' | 'network';
export type LookupResult = ({ status: 'found'; item: FoodItem } | { status: 'notFound' }) & { origin: Origin } | Failure;
export type SearchResult = { status: 'ok'; items: FoodItem[] } | Failure;

const DAY = 86_400_000;
/** A cached product older than this is refreshed in the background (it is still shown at once). */
export const FRESH_FOR = 7 * DAY;
/** How long "not found" is believed before asking again. */
export const NOT_FOUND_FOR = DAY;

export interface LookupStats {
  lookups: number;
  memoryHits: number;
  deviceHits: number;
  network: number;
  /** callers that joined a request already in flight instead of starting another */
  shared: number;
  retries: number;
  failures: number;
  revalidations: number;
  /** ms per lookup, by where the answer came from */
  timings: Record<Origin, number[]>;
}

interface Options {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
  isOnline?: () => boolean;
  now?: () => number;
  store?: ProductStore;
  /** how long to wait before retry n (tests make it instant) */
  backoff?: (attempt: number) => number;
  retries?: number;
}

/**
 * Open Food Facts' published limits are 15 product reads and 10 searches per minute per IP
 * address, and going over risks an IP ban. The client stays under them on its own: lookups
 * answered from the cache never count, and a busy reply is never retried straight away.
 */
const PRODUCT_BUDGET = 14;
const SEARCH_BUDGET = 9;

/** 400 ms, 800 ms… with ±50% jitter so many phones retrying don't stampede together. */
export const defaultBackoff = (attempt: number) => 400 * 2 ** attempt * (0.5 + Math.random());

export function createFoodApi(opts: Options = {}) {
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const timeoutMs = opts.timeoutMs ?? 6_000;
  const searchTimeoutMs = opts.timeoutMs ?? 10_000;
  // Offline only when the device explicitly says so (some environments leave onLine undefined).
  const isOnline = opts.isOnline ?? (() => typeof navigator === 'undefined' || navigator.onLine !== false);
  const now = opts.now ?? (() => Date.now());
  const store = opts.store ?? idbProductStore;
  const backoff = opts.backoff ?? defaultBackoff;
  const maxRetries = opts.retries ?? 2;
  const memory = new Map<string, CachedProduct>();
  const inflight = new Map<string, Promise<CachedProduct | Failure>>();
  const searches = new Map<string, SearchResult>();
  const searchInflight = new Map<string, Promise<SearchResult>>();
  const searchTimes: number[] = [];
  const productTimes: number[] = [];
  /** Take one request from a rolling one-minute budget, or say there's none left. */
  const spend = (times: number[], budget: number) => {
    const t = now();
    while (times.length && t - times[0] > 60_000) times.shift();
    if (times.length >= budget) return false;
    times.push(t);
    return true;
  };
  const stats: LookupStats = {
    lookups: 0, memoryHits: 0, deviceHits: 0, network: 0, shared: 0, retries: 0, failures: 0, revalidations: 0,
    timings: { memory: [], device: [], network: [] },
  };

  /** GET JSON with a timeout; returns the HTTP status and body, or a failure. */
  async function get(url: string, signal?: AbortSignal, ms = timeoutMs): Promise<{ status: number; body: unknown } | Failure> {
    if (!isOnline()) return { status: 'offline' };
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), ms);
    const onAbort = () => ctrl.abort();
    signal?.addEventListener('abort', onAbort);
    try {
      const res = await fetchImpl(url, { signal: ctrl.signal });
      if (res.status === 429 || res.status === 503) return { status: 'busy' };
      if (res.status >= 500) return { status: 'error' };
      const body = res.status === 404 || res.ok ? await res.json().catch(() => null) : null;
      return { status: res.status, body };
    } catch (e) {
      if ((e as Error)?.name === 'AbortError') return signal?.aborted ? { status: 'error' } : { status: 'timeout' };
      // A rate-limited reply has no CORS header, so the browser reports it as a network error.
      return { status: isOnline() ? 'error' : 'offline' };
    } finally {
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
    }
  }

  /** One product request, retried on temporary failures. */
  async function fetchProduct(key: string, signal?: AbortSignal): Promise<CachedProduct | Failure> {
    for (let attempt = 0; ; attempt++) {
      if (!spend(productTimes, PRODUCT_BUDGET)) return { status: 'busy' };
      stats.network++;
      const r = await get(`${BASE}/api/v2/product/${key}?fields=${OFF_FIELDS}`, signal);
      if ('body' in r) {
        const body = r.body as { status?: number; product?: Record<string, unknown> } | null;
        if (r.status === 200 && body?.status === 1 && body.product) return { status: 'found', raw: body.product, fetchedAt: now() };
        if (r.status === 404 || body?.status === 0) return { status: 'notFound', fetchedAt: now() };
        return { status: 'error' };
      }
      // Timeouts and dropped connections are worth another try; a rate limit isn't (it lasts a minute).
      const retryable = (r.status === 'timeout' || r.status === 'error') && attempt < maxRetries && !signal?.aborted;
      if (!retryable) return r;
      stats.retries++;
      await new Promise((res) => setTimeout(res, backoff(attempt)));
    }
  }

  /** Network fetch for a key, shared by concurrent callers; caches whatever it learns. */
  function load(key: string, signal?: AbortSignal): Promise<CachedProduct | Failure> {
    const running = inflight.get(key);
    if (running) {
      stats.shared++;
      return running;
    }
    const p = fetchProduct(key, signal).then((r) => {
      if ('fetchedAt' in r) {
        memory.set(key, r);
        void store.put(key, r);
      }
      return r;
    });
    inflight.set(key, p);
    void p.finally(() => inflight.delete(key));
    return p;
  }

  const toResult = (rec: CachedProduct, lang: 'en' | 'ar', origin: Origin): LookupResult =>
    rec.status === 'found' && rec.raw ? { status: 'found', item: fromOpenFoodFacts(rec.raw, lang), origin } : { status: 'notFound', origin };

  /**
   * Look up a barcode. `onUpdate` is called if a stale cached answer is shown first and a
   * newer one then arrives. `force` skips a remembered "not found" (the user asked to retry).
   */
  async function lookup(
    gtin: string,
    lang: 'en' | 'ar',
    signal?: AbortSignal,
    opts: { onUpdate?: (r: LookupResult) => void; force?: boolean } = {},
  ): Promise<LookupResult> {
    const started = now();
    stats.lookups++;
    const key = productKey(gtin);
    const done = (r: LookupResult): LookupResult => {
      if ('origin' in r) stats.timings[r.origin].push(now() - started);
      else stats.failures++;
      return r;
    };

    let cached = memory.get(key);
    let origin: Origin = 'memory';
    if (!cached) {
      cached = await store.get(key);
      origin = 'device';
      if (cached) memory.set(key, cached);
    }
    if (cached) {
      const age = now() - cached.fetchedAt;
      const usable = cached.status === 'found' || (age < NOT_FOUND_FOR && !opts.force);
      if (usable) {
        if (origin === 'memory') stats.memoryHits++;
        else stats.deviceHits++;
        // Stale: answer now, refresh quietly, and tell the caller only if something changed.
        if (cached.status === 'found' && age > FRESH_FOR && isOnline()) {
          stats.revalidations++;
          const before = JSON.stringify(cached.raw);
          void load(key).then((r) => {
            if ('fetchedAt' in r && r.status === 'found' && JSON.stringify(r.raw) !== before) opts.onUpdate?.(toResult(r, lang, 'network'));
          });
        }
        return done(toResult(cached, lang, origin));
      }
    }

    const r = await load(key, signal);
    if ('fetchedAt' in r) return done(toResult(r, lang, 'network'));
    // Offline or failing, but an older answer exists: better than nothing.
    if (cached?.status === 'found') return done(toResult(cached, lang, 'device'));
    return done(r);
  }

  async function search(query: string, lang: 'en' | 'ar', signal?: AbortSignal): Promise<SearchResult> {
    const q = query.trim().toLowerCase();
    const key = `${lang}:${q}`;
    const cached = searches.get(key);
    if (cached) return cached;
    const running = searchInflight.get(key);
    if (running) return running;
    if (!spend(searchTimes, SEARCH_BUDGET)) return { status: 'busy' };
    const url = `${SEARCH}?q=${encodeURIComponent(q)}&page_size=24&langs=${lang === 'ar' ? 'ar,en' : 'en,ar'}&fields=${OFF_FIELDS}`;
    const p = (async (): Promise<SearchResult> => {
      const r = await get(url, signal, searchTimeoutMs);
      if (!('body' in r)) return r;
      if (r.status !== 200) return { status: 'error' };
      const hits = (r.body as { hits?: Record<string, unknown>[] } | null)?.hits ?? [];
      const list = hits
        .map((h) => fromOpenFoodFacts(h, lang))
        // A result with no name is useless to pick from.
        .filter((it) => it.name && it.name !== it.barcode);
      const result: SearchResult = { status: 'ok', items: rankByName(q, list) };
      searches.set(key, result);
      // Products seen in search are known products: a later scan of one is instant.
      hits.forEach((h) => {
        const code = typeof h.code === 'string' ? h.code : '';
        if (/^\d{8,14}$/.test(code) && !memory.has(productKey(code))) memory.set(productKey(code), { status: 'found', raw: h, fetchedAt: now() });
      });
      return result;
    })();
    searchInflight.set(key, p);
    void p.finally(() => searchInflight.delete(key));
    return p;
  }

  return { lookup, search, stats };
}

/** The app's shared client (one cache, one rate-limit budget). */
export const foodApi = createFoodApi();

/** p50/p95 of a list of timings (ms). */
export function percentiles(xs: number[]): { p50: number; p95: number; n: number } {
  if (!xs.length) return { p50: 0, p95: 0, n: 0 };
  const s = [...xs].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))];
  return { p50: at(0.5), p95: at(0.95), n: s.length };
}
