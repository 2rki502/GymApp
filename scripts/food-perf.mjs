// Food lookup performance, measured in a real browser against the live Open Food Facts service.
// Usage: node scripts/food-perf.mjs [baseUrl]   (needs the dev server: npm run dev)
//
// Measures barcode lookup time (network, memory cache, device cache, offline), duplicate-request
// sharing, search time (English and Arabic) and barcode decoding time per camera frame.
// The barcodes are real products registered with the Saudi Food and Drug Authority (a mix of
// products that are and aren't in the database). Requests are spaced to respect the database's
// rate limit (about 100 product reads a minute): this takes about two minutes.
import { chromium } from 'playwright-core';

const BASE = process.argv[2] ?? 'http://localhost:5173';
// 25 barcodes keeps the run under the rate limit (about 2 minutes at 15 lookups a minute).
const CODES = [
  '6281007728379', '6281007022392', '5400272556901', '045255116748', '5400272558097', '8433329050104', '9556252132606', '846656006528',
  '8018699009565', '6281007021845', '6281007202862', '4008400404127', '787325200734', '80177173', '6937476800121', '5776879012158',
  '6291107380322', '6223006315358', '6281007029643', '6902265111719', '9300667037298', '7622300675981', '6290050000134', '6281004751035',
  '8690629219406',
];
const QUERIES = ['almarai laban', 'nutella', 'protein bar', 'لبن المراعي', 'تمر', 'pepsi'];

async function launch() {
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel });
    } catch {
      // try the next browser
    }
  }
  throw new Error('Install Microsoft Edge or Google Chrome.');
}

const browser = await launch();
const page = await (await browser.newContext()).newPage();
await page.goto(BASE);
await page.waitForTimeout(800);

const result = await page.evaluate(
  async ({ CODES, QUERIES }) => {
    const { createFoodApi, percentiles } = await import('/src/lib/foodApi.ts');
    const { idbProductStore } = await import('/src/lib/productStore.ts');
    const wait = (ms) => new Promise((r) => setTimeout(r, ms));
    // Start from an empty device cache.
    await new Promise((r) => {
      const req = indexedDB.deleteDatabase('forge-food');
      req.onsuccess = req.onerror = req.onblocked = () => r();
    });
    const time = async (fn) => {
      const t = performance.now();
      const r = await fn();
      return { ms: performance.now() - t, r };
    };

    // 1. Cold: every lookup goes to the network.
    const api = createFoodApi({ store: idbProductStore });
    const cold = [];
    const outcome = { found: 0, notFound: 0, failed: 0, complete: 0, partial: 0, suspect: 0, noNutrition: 0, arabic: 0, image: 0 };
    for (const c of CODES) {
      const { ms, r } = await time(() => api.lookup(c, 'en'));
      if ('origin' in r) cold.push(ms);
      if (r.status === 'found') {
        outcome.found++;
        if (!r.item.per100) outcome.noNutrition++;
        else outcome[r.item.meta?.quality ?? 'partial']++;
        if (r.item.image) outcome.image++;
        const ar = await api.lookup(c, 'ar');
        if (ar.status === 'found' && /[؀-ۿ]/.test(ar.item.name)) outcome.arabic++;
      } else if (r.status === 'notFound') outcome.notFound++;
      else outcome.failed++;
      await wait(4500); // 15 product reads a minute is the database's limit
    }

    // 2. Same session again: memory.
    const memory = [];
    for (const c of CODES) {
      const { ms, r } = await time(() => api.lookup(c, 'en'));
      if ('origin' in r && r.origin === 'memory') memory.push(ms);
    }

    // 3. A new session (app reopened): the device cache.
    const reopened = createFoodApi({ store: idbProductStore });
    const device = [];
    let deviceFound = 0;
    for (const c of CODES) {
      const { ms, r } = await time(() => reopened.lookup(c, 'en'));
      if (r.status === 'found') deviceFound++;
      if ('origin' in r && r.origin === 'device') device.push(ms);
    }

    // 4. Offline, app reopened: previously scanned products still appear.
    const offline = createFoodApi({ store: idbProductStore, isOnline: () => false });
    let offlineFound = 0;
    for (const c of CODES) if ((await offline.lookup(c, 'en')).status === 'found') offlineFound++;

    // 5. Ten identical lookups at once (a scanner firing repeatedly): one request.
    let requests = 0;
    const counting = createFoodApi({
      store: { get: async () => undefined, put: async () => {} },
      fetchImpl: (...a) => {
        requests++;
        return fetch(...a);
      },
    });
    await Promise.all(Array.from({ length: 10 }, () => counting.lookup('5449000000996', 'en')));

    // 6. Search, English and Arabic.
    const search = [];
    const searchOk = [];
    for (const q of QUERIES) {
      const { ms, r } = await time(() => api.search(q, /[؀-ۿ]/.test(q) ? 'ar' : 'en'));
      search.push(ms);
      searchOk.push(`${q}: ${r.status === 'ok' ? `${r.items.length} results` : r.status}`);
      await wait(7000); // 10 searches a minute
    }

    return {
      outcome,
      cold: percentiles(cold),
      memory: percentiles(memory),
      device: percentiles(device),
      offlineFound,
      deviceFound,
      duplicateRequests: requests,
      search: percentiles(search),
      searchOk,
      stats: { ...api.stats, timings: undefined },
    };
  },
  { CODES, QUERIES },
);

// Barcode decoding: draw real EAN-13 codes on a 1280×720 "camera frame" and time the decoder,
// in good light and in dim, low-contrast, noisy light.
const decode = await page.evaluate(async () => {
  const scanner = await import('/src/lib/scanner.ts');
  const detector = await scanner.loadDetector();
  const detectorKind = scanner.detectorKind;
  const L = ['0001101', '0011001', '0010011', '0111101', '0100011', '0110001', '0101111', '0111011', '0110111', '0001011'];
  const G = L.map((p) => p.split('').reverse().map((b) => (b === '1' ? '0' : '1')).join('').split('').reverse().join(''));
  const Gp = L.map((p) => p.split('').map((b) => (b === '1' ? '0' : '1')).reverse().join(''));
  const R = L.map((p) => p.split('').map((b) => (b === '1' ? '0' : '1')).join(''));
  const PARITY = ['LLLLLL', 'LLGLGG', 'LLGGLG', 'LLGGGL', 'LGLLGG', 'LGGLLG', 'LGGGLL', 'LGLGLG', 'LGLGGL', 'LGGLGL'];
  void G;
  const bits = (code) => {
    const d = code.split('').map(Number);
    let s = '101';
    for (let i = 1; i <= 6; i++) s += PARITY[d[0]][i - 1] === 'L' ? L[d[i]] : Gp[d[i]];
    s += '01010';
    for (let i = 7; i <= 12; i++) s += R[d[i]];
    return s + '101';
  };
  const frame = (code, dim) => {
    const c = document.createElement('canvas');
    c.width = 1280;
    c.height = 720;
    const x = c.getContext('2d');
    x.fillStyle = dim ? '#6a6a6a' : '#f2f2f2';
    x.fillRect(0, 0, 1280, 720);
    const b = bits(code);
    const w = 4;
    const left = (1280 - b.length * w) / 2;
    x.fillStyle = dim ? '#3a3a3a' : '#111';
    for (let i = 0; i < b.length; i++) if (b[i] === '1') x.fillRect(left + i * w, 240, w, 240);
    if (dim) {
      const img = x.getImageData(0, 0, 1280, 720);
      for (let i = 0; i < img.data.length; i += 4) {
        const n = (Math.random() - 0.5) * 40;
        img.data[i] += n;
        img.data[i + 1] += n;
        img.data[i + 2] += n;
      }
      x.putImageData(img, 0, 0);
    }
    return c;
  };
  const codes = ['6281007023504', '5449000000996', '6223006315358', '4008400404127', '7622300675981'];
  const out = {};
  for (const dim of [false, true]) {
    const times = [];
    let read = 0;
    for (let k = 0; k < 4; k++)
      for (const code of codes) {
        const c = frame(code, dim);
        const t = performance.now();
        const r = await detector.detect(c);
        times.push(performance.now() - t);
        if (r[0]?.rawValue === code) read++;
      }
    times.sort((a, b) => a - b);
    out[dim ? 'dim' : 'good'] = { p50: times[times.length >> 1], p95: times[Math.floor(times.length * 0.95)], read: `${read}/${times.length}` };
  }
  return { engine: detectorKind, ...out };
});

await browser.close();
const ms = (p) => `p50 ${p.p50.toFixed(1)} ms · p95 ${p.p95.toFixed(1)} ms (n=${p.n})`;
console.log('Barcode lookups (Saudi-market sample of', CODES.length, 'real barcodes)');
console.log('  outcome      ', result.outcome);
console.log('  network      ', ms(result.cold));
console.log('  memory cache ', ms(result.memory));
console.log('  device cache ', ms(result.device), '(app reopened)');
console.log('  offline      ', `${result.offlineFound} of ${result.deviceFound} cached products still shown with no connection`);
console.log('  10 identical lookups at once →', result.duplicateRequests, 'network request(s)');
console.log('  client stats ', result.stats);
console.log('Search          ', ms(result.search));
for (const s of result.searchOk) console.log('  ', s);
console.log('Barcode decoding per camera frame (1280×720), engine:', decode.engine);
console.log('  good light   ', `p50 ${decode.good.p50.toFixed(1)} ms · p95 ${decode.good.p95.toFixed(1)} ms · read ${decode.good.read}`);
console.log('  dim + noisy  ', `p50 ${decode.dim.p50.toFixed(1)} ms · p95 ${decode.dim.p95.toFixed(1)} ms · read ${decode.dim.read}`);
