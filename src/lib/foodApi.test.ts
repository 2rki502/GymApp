import { describe, expect, it } from 'vitest';
import { createFoodApi, defaultBackoff, FRESH_FOR, NOT_FOUND_FOR, percentiles } from './foodApi';
import { memoryProductStore } from './productStore';

type Reply = { status: number; body?: unknown } | 'network-error' | 'hang';

/** A pretend internet: answers each request from a list, and records what was asked. */
function fakeFetch(replies: Reply[]) {
  const calls: string[] = [];
  const fetchImpl = (url: string, init?: { signal?: AbortSignal }) => {
    calls.push(url);
    const r = replies.shift() ?? { status: 404 };
    if (r === 'network-error') return Promise.reject(new TypeError('Failed to fetch'));
    if (r === 'hang')
      return new Promise<never>((_, reject) => init?.signal?.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError'))));
    return Promise.resolve({ ok: r.status >= 200 && r.status < 300, status: r.status, json: () => Promise.resolve(r.body) });
  };
  return { fetchImpl: fetchImpl as unknown as typeof fetch, calls };
}

const coke = { code: '5449000000996', product_name: 'Coca-Cola Original', brands: 'Coca-Cola', quantity: '330 ml', serving_size: '1 can (330 ml)', serving_quantity: 330, nutriments: { 'energy-kcal_100g': 44, proteins_100g: 0, carbohydrates_100g: 10.9, fat_100g: 0 } };
const found = (product: object = coke): Reply => ({ status: 200, body: { status: 1, product } });
const missing: Reply = { status: 404, body: { status: 0 } };

/** A client with an in-memory "device" store, instant retries and a controllable clock. */
function client(replies: Reply[], extra: Partial<Parameters<typeof createFoodApi>[0]> = {}) {
  const net = fakeFetch(replies);
  const store = memoryProductStore();
  let clock = 1_000_000;
  const api = createFoodApi({ fetchImpl: net.fetchImpl, store, backoff: () => 0, now: () => clock, ...extra });
  return { api, store, calls: net.calls, advance: (ms: number) => (clock += ms) };
}

describe('barcode lookup', () => {
  it('finds a product and returns it ready to log', async () => {
    const { api, calls } = client([found()]);
    const r = await api.lookup('5449000000996', 'en');
    expect(r.status === 'found' && r.item.per100?.kcal).toBe(44);
    expect(r.status === 'found' && r.origin).toBe('network');
    expect(calls[0]).toContain('/api/v2/product/5449000000996');
  });

  it('asks once for a UPC: the database answers both forms with the same product', async () => {
    const { api, calls } = client([missing]);
    expect((await api.lookup('012000001291', 'en')).status).toBe('notFound');
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('/product/0012000001291');
  });

  it('reports an unknown product, a busy server, no connection and a timeout distinctly', async () => {
    expect((await client([missing]).api.lookup('5449000000996', 'en')).status).toBe('notFound');
    expect((await client([{ status: 503 }]).api.lookup('5449000000996', 'en')).status).toBe('busy');
    expect((await client(['network-error'], { isOnline: () => false }).api.lookup('5449000000996', 'en')).status).toBe('offline');
    expect((await client(['network-error', 'network-error', 'network-error'], { isOnline: () => true }).api.lookup('5449000000996', 'en')).status).toBe('error');
    expect((await client(['hang', 'hang', 'hang'], { timeoutMs: 10 }).api.lookup('5449000000996', 'en')).status).toBe('timeout');
  });

  it('retries temporary failures with backoff, then succeeds', async () => {
    const waits: number[] = [];
    const { api, calls } = client(['network-error', { status: 502 }, found()], { backoff: (n) => (waits.push(n), 0) });
    const r = await api.lookup('5449000000996', 'en');
    expect(r.status).toBe('found');
    expect(calls).toHaveLength(3);
    expect(waits).toEqual([0, 1]); // attempt numbers: the delay grows each time
    expect(api.stats.retries).toBe(2);
  });

  it("doesn't retry a rate limit (it lasts a minute): it says the database is busy", async () => {
    const { api, calls } = client([{ status: 429 }, found()]);
    expect((await api.lookup('5449000000996', 'en')).status).toBe('busy');
    expect(calls).toHaveLength(1);
  });

  it('stays under the database limit of 15 product reads a minute; cached answers are free', async () => {
    const { api, calls, advance } = client(Array.from({ length: 30 }, () => missing));
    const statuses = [];
    for (let i = 0; i < 16; i++) statuses.push((await api.lookup(`54490000009${String(10 + i)}`, 'en')).status);
    expect(calls).toHaveLength(14);
    expect(statuses.slice(14)).toEqual(['busy', 'busy']);
    expect((await api.lookup('5449000000910', 'en')).status).toBe('notFound'); // cached
    advance(60_001);
    expect((await api.lookup('5449000000925', 'en')).status).toBe('notFound');
  });

  it("doesn't retry when offline or when the product simply isn't there", async () => {
    const offline = client(['network-error'], { isOnline: () => false });
    await offline.api.lookup('5449000000996', 'en');
    expect(offline.calls).toHaveLength(0);
    const unknown = client([missing, found()]);
    await unknown.api.lookup('5449000000996', 'en');
    expect(unknown.calls).toHaveLength(1);
  });

  it('the default backoff grows exponentially, with jitter', () => {
    for (let i = 0; i < 100; i++) {
      const [a, b, c] = [defaultBackoff(0), defaultBackoff(1), defaultBackoff(2)];
      expect(a).toBeGreaterThanOrEqual(200);
      expect(a).toBeLessThanOrEqual(600);
      expect(b).toBeGreaterThanOrEqual(400);
      expect(c).toBeLessThanOrEqual(2400);
    }
    expect(new Set(Array.from({ length: 20 }, () => defaultBackoff(0))).size).toBeGreaterThan(1);
  });
});

describe('caching', () => {
  it('answers a repeat scan from memory with no request', async () => {
    const { api, calls } = client([found()]);
    await api.lookup('5449000000996', 'en');
    const again = await api.lookup('5449000000996', 'en');
    expect(again.status === 'found' && again.origin).toBe('memory');
    expect(calls).toHaveLength(1);
  });

  it('keeps products on the device: instant after a restart, and offline', async () => {
    const first = client([found()]);
    await first.api.lookup('5449000000996', 'en');
    // A new app session with the same device store, and no connection.
    const second = createFoodApi({ fetchImpl: fakeFetch([]).fetchImpl, store: first.store, isOnline: () => false });
    const r = await second.lookup('5449000000996', 'en');
    expect(r.status === 'found' && r.origin).toBe('device');
  });

  it('stores the raw record, so the name follows the app language', async () => {
    const { api } = client([found({ ...coke, product_name_ar: 'كوكا كولا' })]);
    await api.lookup('5449000000996', 'en');
    const ar = await api.lookup('5449000000996', 'ar');
    expect(ar.status === 'found' && ar.item.name).toBe('كوكا كولا');
  });

  it('shows a stale product at once and refreshes it in the background', async () => {
    const { api, calls, advance } = client([found(), found({ ...coke, product_name: 'Coca-Cola Classic' })]);
    await api.lookup('5449000000996', 'en');
    advance(FRESH_FOR + 1);
    const updates: string[] = [];
    const r = await api.lookup('5449000000996', 'en', undefined, { onUpdate: (u) => u.status === 'found' && updates.push(u.item.name) });
    expect(r.status === 'found' && r.item.name).toBe('Coca-Cola Original'); // instant, from cache
    await new Promise((res) => setTimeout(res, 0));
    expect(calls).toHaveLength(2);
    expect(updates).toEqual(['Coca-Cola Classic']);
  });

  it('remembers "not found" for a day, unless the user asks again', async () => {
    const { api, calls, advance } = client([missing, missing, found()]);
    await api.lookup('6287014442772', 'en');
    expect((await api.lookup('6287014442772', 'en')).status).toBe('notFound');
    expect(calls).toHaveLength(1);
    await api.lookup('6287014442772', 'en', undefined, { force: true });
    expect(calls).toHaveLength(2);
    advance(NOT_FOUND_FOR + 1);
    expect((await api.lookup('6287014442772', 'en')).status).toBe('found'); // added to the database since
  });

  it('falls back to an older cached answer when the network fails', async () => {
    const { api, advance } = client([found(), 'network-error', 'network-error', 'network-error']);
    await api.lookup('5449000000996', 'en');
    advance(FRESH_FOR + 1);
    expect((await api.lookup('5449000000996', 'en')).status).toBe('found');
  });
});

describe('duplicate requests', () => {
  it('shares one request between identical lookups in flight', async () => {
    const { api, calls } = client([found()]);
    const [a, b, c] = await Promise.all([api.lookup('5449000000996', 'en'), api.lookup('5449000000996', 'en'), api.lookup('5449000000996', 'ar')]);
    expect([a.status, b.status, c.status]).toEqual(['found', 'found', 'found']);
    expect(calls).toHaveLength(1);
    expect(api.stats.shared).toBe(2);
  });
});

describe('online product search', () => {
  const hit = (code: string, name: string, kcal?: number) => ({ code, product_name: name, brands: ['xx:Pepsi'], nutriments: kcal === undefined ? {} : { 'energy-kcal_100g': kcal } });

  it('uses the search service and returns named products, best name matches first', async () => {
    const { api, calls } = client([{ status: 200, body: { hits: [hit('1', 'Aquafina', 0), hit('2', 'Pepsi', 42), { code: '3', product_name: '', brands: [], nutriments: {} }] } }]);
    const r = await api.search('pepsi', 'en');
    expect(r.status === 'ok' && r.items.map((i) => i.name)).toEqual(['Pepsi', 'Aquafina']);
    expect(calls[0]).toContain('search.openfoodfacts.org/search?q=pepsi');
  });

  it('makes products from search results instant to scan', async () => {
    const { api, calls } = client([{ status: 200, body: { hits: [hit('5449000000996', 'Pepsi', 42)] } }]);
    await api.search('pepsi', 'en');
    expect((await api.lookup('5449000000996', 'en')).status).toBe('found');
    expect(calls).toHaveLength(1);
  });

  it('shares identical searches in flight and caches results', async () => {
    const { api, calls } = client([{ status: 200, body: { hits: [] } }]);
    await Promise.all([api.search('laban', 'ar'), api.search('laban', 'ar')]);
    await api.search('LABAN ', 'ar');
    expect(calls).toHaveLength(1);
  });

  it('stays under a polite request budget', async () => {
    const { api, calls } = client(Array.from({ length: 30 }, () => ({ status: 200, body: { hits: [] } })), { now: () => 0 });
    const results = [];
    for (let i = 0; i < 20; i++) results.push((await api.search(`q${i}`, 'en')).status);
    expect(results.filter((s) => s === 'busy').length).toBeGreaterThan(0);
    expect(calls.length).toBeLessThanOrEqual(9);
  });

  it('treats the server being busy as busy, not as "no results"', async () => {
    expect((await client([{ status: 503 }]).api.search('pepsi', 'en')).status).toBe('busy');
    expect((await client([{ status: 429 }]).api.search('pepsi', 'en')).status).toBe('busy');
  });
});

describe('measuring', () => {
  it('records timings by source and reports p50 / p95', async () => {
    const { api } = client([found()]);
    await api.lookup('5449000000996', 'en');
    await api.lookup('5449000000996', 'en');
    expect(api.stats.timings.network).toHaveLength(1);
    expect(api.stats.timings.memory).toHaveLength(1);
    expect(percentiles([5, 1, 3, 2, 4, 100])).toEqual({ p50: 4, p95: 100, n: 6 });
  });
});
