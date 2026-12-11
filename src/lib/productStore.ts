/**
 * Products looked up by barcode, kept on the device (IndexedDB) so a product scanned before
 * appears instantly next time, also offline. The raw Open Food Facts record is stored (not a
 * translated copy), so the name follows the app language and the original data is preserved.
 */

export interface CachedProduct {
  status: 'found' | 'notFound';
  /** the source's record, as received */
  raw?: Record<string, unknown>;
  /** ms since epoch */
  fetchedAt: number;
}

export interface ProductStore {
  get(key: string): Promise<CachedProduct | undefined>;
  put(key: string, value: CachedProduct): Promise<void>;
}

const DB_NAME = 'forge-food';
const STORE = 'products';
/** Oldest records are dropped beyond this many (a product is a few KB). */
const MAX_RECORDS = 800;

let dbPromise: Promise<IDBDatabase> | null = null;

function open(): Promise<IDBDatabase> {
  dbPromise ??= new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') return reject(new Error('IndexedDB unavailable'));
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IndexedDB open failed'));
  });
  dbPromise.catch(() => (dbPromise = null));
  return dbPromise;
}

function request<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  return open().then(
    (db) =>
      new Promise<T>((resolve, reject) => {
        const tx = db.transaction(STORE, mode);
        const req = fn(tx.objectStore(STORE));
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      }),
  );
}

let writes = 0;

/** Drop the oldest records once the store grows past its limit. */
async function prune() {
  const count = await request('readonly', (s) => s.count());
  if (count <= MAX_RECORDS) return;
  const all = await request('readonly', (s) => s.getAll() as IDBRequest<CachedProduct[]>);
  const keys = await request('readonly', (s) => s.getAllKeys());
  const old = keys.map((k, i) => ({ k, t: all[i]?.fetchedAt ?? 0 })).sort((a, b) => a.t - b.t).slice(0, count - MAX_RECORDS);
  await Promise.all(old.map(({ k }) => request('readwrite', (s) => s.delete(k))));
}

/** The device store. Storage failures never break a lookup: they just mean no cache. */
export const idbProductStore: ProductStore = {
  get: (key) => request('readonly', (s) => s.get(key) as IDBRequest<CachedProduct | undefined>).catch(() => undefined),
  put: async (key, value) => {
    try {
      await request('readwrite', (s) => s.put(value, key));
      if (++writes % 25 === 0) await prune();
    } catch {
      // Private browsing or storage full: carry on without the cache.
    }
  },
};

/** In-memory store, for tests and for browsers without IndexedDB. */
export function memoryProductStore(): ProductStore & { data: Map<string, CachedProduct> } {
  const data = new Map<string, CachedProduct>();
  return { data, get: async (k) => data.get(k), put: async (k, v) => void data.set(k, v) };
}
