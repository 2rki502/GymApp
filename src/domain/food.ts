/**
 * Food lookup: barcodes and QR codes, Open Food Facts products, built-in common foods,
 * serving maths and search. Pure functions only (no network, React or storage).
 */
import type { Intake } from './nutrition';
import type { FoodEntry } from './types';

export type FoodUnit = 'g' | 'ml';
export type MacroKey = 'protein' | 'carbs' | 'fat';

/** A serving the user can pick: an amount in the food's unit (g or ml), with an optional printed label. */
export interface Serving {
  /** a known serving word ("cup", "medium"…), or 'label' / 'package' for a product's own serving */
  key: string;
  amount: number;
  label?: string;
}

/** A common food bundled with the app (see data/foods.ts). */
export interface BuiltInFood {
  id: string;
  /** USDA FoodData Central id, for traceability */
  fdcId: number;
  name: string;
  nameAr: string;
  /** extra search words, both languages */
  words: string;
  unit: FoodUnit;
  per100: Intake;
  servings: Serving[];
}

/** Nutrients beyond the big four, per 100 g/ml. null = the source doesn't say (never shown as 0). */
export interface Extras {
  satFat: number | null;
  sugar: number | null;
  fiber: number | null;
  /** milligrams */
  sodiumMg: number | null;
}

/**
 * Where a food's numbers come from, so the app never overstates them:
 * - reference: lab-analysed reference data (USDA FoodData Central, bundled with the app)
 * - community: a crowd-sourced database entry (Open Food Facts), typed from the label by volunteers
 * - user: entered by this user
 */
export type Verification = 'reference' | 'community' | 'user';

/** Problems found when checking a product's numbers (see validateNutrition). */
export type QualityIssue =
  | 'energyMismatch' // calories don't match protein, carbs and fat
  | 'macroSum' // more than 100 g of macros per 100 g
  | 'energyUnitFixed'; // calories were stored in kJ and have been converted

export interface FoodMeta {
  provider: 'usda' | 'off' | 'user';
  verification: Verification;
  /** complete = calories and all three macros present and consistent */
  quality: 'complete' | 'partial' | 'suspect';
  issues: QualityIssue[];
  /** what the source label gave its numbers per; values here are always stored per 100 g/ml */
  labelBasis?: 'per100' | 'serving';
  /** ISO date the source last changed this product */
  updatedAt?: string;
  countries?: string[];
  ingredients?: string;
  allergens?: string[];
}

/** Anything that can be logged: a built-in food, a database product, or a recent entry. */
export interface FoodItem {
  source: 'builtin' | 'off' | 'recent';
  id: string;
  name: string;
  brand?: string;
  barcode?: string;
  unit: FoodUnit;
  /** null = the source has no usable nutrition: the user must enter it */
  per100: Intake | null;
  /** macros the source didn't provide (shown as 0, flagged for checking) */
  missing: MacroKey[];
  servings: Serving[];
  image?: string;
  /** a manually entered recent food: only whole portions make sense (no per-100 data) */
  portionOnly?: boolean;
  /** per 100 g/ml, when the source has them */
  extras?: Extras;
  meta?: FoodMeta;
}

// ── Codes ──────────────────────────────────────────────────────────────────

export type CodeResult = { ok: true; gtin: string } | { ok: false; reason: 'empty' | 'format' | 'checksum' | 'notProduct' };

/** GS1 check digit (EAN-8, UPC-A, EAN-13, GTIN-14 all use it). */
function checkDigitOk(code: string): boolean {
  const ds = code.split('').map(Number);
  const check = ds.pop()!;
  let sum = 0;
  ds.reverse().forEach((d, i) => (sum += d * (i % 2 === 0 ? 3 : 1)));
  return (10 - (sum % 10)) % 10 === check;
}

/** UPC-E (8 digits, the short code on small packs) → the full 12-digit UPC-A. */
function expandUpcE(code: string): string | null {
  if (!/^[01]\d{7}$/.test(code)) return null;
  const ns = code[0];
  const [d1, d2, d3, d4, d5, d6] = code.slice(1, 7);
  const check = code[7];
  let body: string;
  if ('012'.includes(d6)) body = `${d1}${d2}${d6}0000${d3}${d4}${d5}`;
  else if (d6 === '3') body = `${d1}${d2}${d3}00000${d4}${d5}`;
  else if (d6 === '4') body = `${d1}${d2}${d3}${d4}00000${d5}`;
  else body = `${d1}${d2}${d3}${d4}${d5}0000${d6}`;
  const upcA = `${ns}${body}${check}`;
  return checkDigitOk(upcA) ? upcA : null;
}

/** A GTIN-14 with a leading 0 is the same product as its 13-digit form (what databases use). */
const shorten = (gtin: string) => (gtin.length === 14 && gtin.startsWith('0') ? gtin.slice(1) : gtin);

function fromDigits(d: string): CodeResult {
  if (d.length === 8) {
    const upcA = expandUpcE(d);
    if (upcA) return { ok: true, gtin: upcA };
    return checkDigitOk(d) ? { ok: true, gtin: d } : { ok: false, reason: 'checksum' };
  }
  if (d.length === 12 || d.length === 13 || d.length === 14) {
    return checkDigitOk(d) ? { ok: true, gtin: shorten(d) } : { ok: false, reason: 'checksum' };
  }
  return { ok: false, reason: 'format' };
}

/**
 * Turn whatever was scanned or typed into a product number (GTIN), or say why not.
 * Accepts retail barcodes (EAN-13/8, UPC-A/E), GS1 Digital Link QR codes
 * (https://…/01/<GTIN>…) and GS1 element strings ("(01)<GTIN>…").
 */
export function parseScannedCode(raw: string): CodeResult {
  const s = raw.trim();
  if (!s) return { ok: false, reason: 'empty' };
  if (/^\d+$/.test(s)) return fromDigits(s);
  // GS1 Digital Link: any domain, the product number follows the "01" key in the path.
  const link = /\/01\/(\d{8}|\d{12,14})(?:[/?#]|$)/.exec(s);
  if (link) return fromDigits(link[1]);
  // GS1 element string, human-readable or raw (as in GS1 QR / DataMatrix).
  const element = /^\(01\)(\d{14})/.exec(s) ?? /^\u001d?01(\d{14})/.exec(s);
  if (element) return fromDigits(element[1]);
  return { ok: false, reason: 'notProduct' };
}

/**
 * One key per product for caching: a UPC-A (12 digits) and its 13-digit "0"-prefixed EAN form
 * are the same product, and Open Food Facts answers either with the same record.
 */
export const productKey = (gtin: string) => (gtin.length === 12 ? `0${gtin}` : gtin);

// ── Open Food Facts ────────────────────────────────────────────────────────

/** The fields requested from Open Food Facts (keeps responses small). */
export const OFF_FIELDS = [
  'code', 'product_name', 'product_name_en', 'product_name_ar', 'generic_name', 'brands', 'quantity',
  'product_quantity', 'product_quantity_unit', 'serving_size', 'serving_quantity', 'nutriments', 'image_front_small_url',
  'nutrition_data_per', 'last_modified_t', 'countries_tags', 'allergens_tags', 'ingredients_text', 'ingredients_text_en', 'ingredients_text_ar',
].join(',');

const num = (v: unknown): number | undefined => {
  const n = typeof v === 'string' ? Number(v) : v;
  return typeof n === 'number' && Number.isFinite(n) ? n : undefined;
};
const str = (v: unknown) => (typeof v === 'string' ? v.trim() : '');

const LIQUID = /\b\d*[.,]?\d*\s*(ml|cl|dl|l|litre|liter|fl\.?\s?oz)\b/i;

const MACROS3: MacroKey[] = ['protein', 'carbs', 'fat'];

/**
 * Check per-100 numbers for things a real label can't say. Returns the problems found;
 * nothing is changed or filled in here.
 */
export function validateNutrition(per100: Intake, missing: MacroKey[]): QualityIssue[] {
  const issues: QualityIssue[] = [];
  if (missing.length) return issues; // can't cross-check with a macro unknown
  const { kcal, protein, carbs, fat } = per100;
  if (protein + carbs + fat > 105) issues.push('macroSum');
  // Atwater factors. Fibre, alcohol and sugar alcohols make labels differ a little, so allow a wide margin.
  const fromMacros = protein * 4 + carbs * 4 + fat * 9;
  if (Math.abs(kcal - fromMacros) > Math.max(40, kcal * 0.35)) issues.push('energyMismatch');
  return issues;
}

/** Convert a raw Open Food Facts product into a loggable item, refusing to guess missing nutrition. */
export function fromOpenFoodFacts(p: Record<string, unknown>, lang: 'en' | 'ar'): FoodItem {
  const n = (p.nutriments ?? {}) as Record<string, unknown>;
  const code = str(p.code);
  const brands = Array.isArray(p.brands) ? (p.brands as unknown[]).map(str).join(', ') : str(p.brands);
  const brand = brands.split(',')[0]?.replace(/^[a-z]{2}:/, '').trim() || undefined;
  const name = str(p[`product_name_${lang}`]) || str(p.product_name) || str(p.product_name_en) || str(p.product_name_ar) || str(p.generic_name) || brand || code;

  const unitText = `${str(p.product_quantity_unit)} ${str(p.quantity)} ${str(p.serving_size)}`;
  const unit: FoodUnit = str(p.product_quantity_unit).toLowerCase() === 'ml' || LIQUID.test(unitText) ? 'ml' : 'g';

  const macros = { protein: num(n.proteins_100g), carbs: num(n.carbohydrates_100g), fat: num(n.fat_100g) };
  const missing = MACROS3.filter((k) => macros[k] === undefined || macros[k]! < 0 || macros[k]! > 100);
  const noMacros = missing.length === 3;
  const fromMacros = noMacros ? undefined : MACROS3.reduce((sum, k) => sum + (macros[k] ?? 0) * (k === 'fat' ? 9 : 4), 0);

  // Energy: kcal as given, else converted from kJ (a unit conversion, not a guess).
  const kJ = num(n.energy_100g);
  let kcalRaw = num(n['energy-kcal_100g']) ?? (kJ !== undefined ? kJ / 4.184 : undefined);
  const issues: QualityIssue[] = [];
  // A kJ figure typed into the kcal field (over 900 kcal/100 g is impossible): convert it only when
  // the macros confirm that reading, otherwise leave the product without nutrition.
  if (kcalRaw !== undefined && kcalRaw > 900 && missing.length === 0 && fromMacros !== undefined) {
    const asKj = kcalRaw / 4.184;
    if (Math.abs(asKj - fromMacros) <= Math.max(40, asKj * 0.25)) {
      kcalRaw = asKj;
      issues.push('energyUnitFixed');
    }
  }

  let per100: Intake | null = null;
  // Usable only with real energy: 0 kcal with no macros at all is an empty record, not a 0-kcal food.
  if (kcalRaw !== undefined && kcalRaw >= 0 && kcalRaw <= 900 && !(kcalRaw === 0 && noMacros)) {
    const ok = (v: number | undefined) => (v !== undefined && v >= 0 && v <= 100 ? v : 0);
    per100 = { kcal: Math.round(kcalRaw), protein: ok(macros.protein), carbs: ok(macros.carbs), fat: ok(macros.fat) };
    issues.push(...validateNutrition(per100, missing));
  }

  const g = (k: string) => {
    const v = num(n[k]);
    return v !== undefined && v >= 0 && v <= 100 ? v : null;
  };
  const sodium = g('sodium_100g') ?? (g('salt_100g') !== null ? g('salt_100g')! / 2.5 : null);
  const extras: Extras = { satFat: g('saturated-fat_100g'), sugar: g('sugars_100g'), fiber: g('fiber_100g'), sodiumMg: sodium === null ? null : Math.round(sodium * 1000) };

  const servings: Serving[] = [];
  const sq = num(p.serving_quantity);
  if (sq && sq > 0 && sq <= 3000) servings.push({ key: 'label', label: str(p.serving_size) || `${sq} ${unit}`, amount: sq });
  // The whole pack is offered separately and never mistaken for the serving size.
  const pq = num(p.product_quantity);
  if (pq && pq > 0 && pq <= 3000 && (!sq || Math.abs(pq - sq) > 1)) servings.push({ key: 'package', label: str(p.quantity) || `${pq} ${unit}`, amount: pq });

  const image = str(p.image_front_small_url);
  const modified = num(p.last_modified_t);
  const tags = (v: unknown) => (Array.isArray(v) ? (v as unknown[]).map(str).filter(Boolean) : []);
  const ingredients = str(p[`ingredients_text_${lang}`]) || str(p.ingredients_text);
  const allergens = tags(p.allergens_tags).map((a) => a.replace(/^[a-z]{2}:/, ''));
  const countries = tags(p.countries_tags).map((c) => c.replace(/^[a-z]{2}:/, ''));
  return {
    source: 'off',
    id: `off:${code}`,
    name,
    brand,
    barcode: code || undefined,
    unit,
    per100,
    missing: per100 ? missing : [],
    servings,
    image: image.startsWith('https://') ? image : undefined,
    extras,
    meta: {
      provider: 'off',
      verification: 'community',
      quality: !per100 ? 'partial' : issues.some((i) => i !== 'energyUnitFixed') ? 'suspect' : missing.length ? 'partial' : 'complete',
      issues,
      labelBasis: str(p.nutrition_data_per) === 'serving' ? 'serving' : 'per100',
      ...(modified ? { updatedAt: new Date(modified * 1000).toISOString() } : {}),
      ...(countries.length ? { countries } : {}),
      ...(ingredients ? { ingredients: ingredients.slice(0, 600) } : {}),
      ...(allergens.length ? { allergens } : {}),
    },
  };
}

// ── Foods the user has logged ──────────────────────────────────────────────

/** A logged food as something to log again (keeps its barcode, so a later scan finds it). */
export function itemFromEntry(e: FoodEntry, servingFallback: string): FoodItem {
  const user: FoodMeta = { provider: 'user', verification: 'user', quality: e.missing?.length ? 'partial' : 'complete', issues: [] };
  if (e.per100 && e.amount && e.unit) {
    return {
      source: 'recent', id: `recent:${e.id}`, name: e.name, brand: e.brand, barcode: e.barcode, unit: e.unit, per100: e.per100,
      missing: e.missing ?? [], servings: [{ key: 'label', label: e.servingLabel ?? servingFallback, amount: e.amount }],
      ...(e.source === 'manual' ? { meta: { ...user } } : {}),
    };
  }
  // Entered by hand: one portion = what was logged.
  return {
    source: 'recent', id: `recent:${e.id}`, name: e.name, brand: e.brand, barcode: e.barcode, unit: 'g', portionOnly: true, missing: e.missing ?? [],
    per100: { kcal: e.kcal, protein: e.protein, carbs: e.carbs, fat: e.fat },
    servings: [{ key: 'asLogged', amount: 100 }],
    meta: { ...user },
  };
}

/** The latest diary entry for a barcode: the user's own product, found instantly and offline. */
export function loggedProduct(gtin: string, log: FoodEntry[]): FoodEntry | null {
  const key = productKey(gtin);
  let best: FoodEntry | null = null;
  for (const e of log) if (e.barcode && productKey(e.barcode) === key && (!best || e.createdAt > best.createdAt)) best = e;
  return best;
}

/**
 * How much of this food the user logged last time, to start from that amount.
 * Matched by barcode, else by name and brand.
 */
export function lastAmount(item: Pick<FoodItem, 'name' | 'brand' | 'barcode'>, log: FoodEntry[]): number | null {
  let best: FoodEntry | null = null;
  const same = (e: FoodEntry) =>
    item.barcode ? !!e.barcode && productKey(e.barcode) === productKey(item.barcode) : e.name === item.name && e.brand === item.brand;
  for (const e of log) if (e.amount && same(e) && (!best || e.createdAt > best.createdAt)) best = e;
  return best?.amount ?? null;
}

// ── Maths ──────────────────────────────────────────────────────────────────

const round1 = (x: number) => Math.round(x * 10) / 10;

/** Extra nutrients for `amount` grams/ml; unknown values stay unknown. */
export function extrasFor(extras: Extras, amount: number): Extras {
  const f = amount / 100;
  const scale = (v: number | null, digits = 1) => (v === null ? null : Math.round(v * f * 10 ** digits) / 10 ** digits);
  return { satFat: scale(extras.satFat), sugar: scale(extras.sugar), fiber: scale(extras.fiber), sodiumMg: scale(extras.sodiumMg, 0) };
}

/** Nutrition for `amount` grams/ml of a food with the given per-100 values. */
export function nutritionFor(per100: Intake, amount: number): Intake {
  const f = amount / 100;
  return { kcal: Math.round(per100.kcal * f), protein: round1(per100.protein * f), carbs: round1(per100.carbs * f), fat: round1(per100.fat * f) };
}

// ── Search ─────────────────────────────────────────────────────────────────

/** Lower-case, strip Arabic diacritics and unify letter variants (أ/إ/آ→ا, ة→ه, ى→ي). */
export function normalize(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ْٰ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();
}

/** Words of a text, also without the Arabic article "ال", so "الرز" matches "رز". */
const words = (s: string) => normalize(s).split(' ').flatMap((w) => (w.startsWith('ال') && w.length > 3 ? [w, w.slice(2)] : [w]));

/** 0 = a word starts with the token, 1 = contains it, null = no match. */
function tokenScore(token: string, ws: string[]): number | null {
  if (ws.some((w) => w.startsWith(token))) return 0;
  if (ws.some((w) => w.includes(token))) return 1;
  return null;
}

/** Built-in foods matching every word of the query, best matches first. */
export function searchBuiltIn(query: string, foods: BuiltInFood[]): BuiltInFood[] {
  const tokens = normalize(query).split(' ').filter(Boolean);
  if (!tokens.length || tokens.join('').length < 2) return [];
  const scored: { f: BuiltInFood; score: number }[] = [];
  foods.forEach((f) => {
    const nameWords = [...words(f.name), ...words(f.nameAr)];
    const extra = words(f.words);
    let total = 0;
    for (const t of tokens) {
      const inName = tokenScore(t, nameWords);
      const inWords = tokenScore(t, extra);
      if (inName === null && inWords === null) return;
      total += inName !== null ? inName : 2 + inWords!;
    }
    scored.push({ f, score: total });
  });
  return scored.sort((a, b) => a.score - b.score).map((s) => s.f);
}

/** Re-rank database results so a name match beats a brand-only match (Pepsi before Aquafina). */
export function rankByName<T extends { name: string; brand?: string }>(query: string, items: T[]): T[] {
  const q = normalize(query);
  const score = (it: T) => {
    const name = normalize(it.name);
    if (name === q) return 0;
    if (name.startsWith(q)) return 1;
    if (name.split(' ').some((w) => w.startsWith(q))) return 2;
    if (name.includes(q)) return 3;
    return 4;
  };
  return items.map((it, i) => ({ it, i, s: score(it) })).sort((a, b) => a.s - b.s || a.i - b.i).map((x) => x.it);
}
