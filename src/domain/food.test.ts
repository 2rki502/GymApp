import { describe, expect, it } from 'vitest';
import {
  extrasFor, fromOpenFoodFacts, itemFromEntry, lastAmount, loggedProduct, nutritionFor, parseScannedCode, productKey, rankByName,
  searchBuiltIn, validateNutrition, type BuiltInFood,
} from './food';
import type { FoodEntry } from './types';

describe('scanned codes', () => {
  it('accepts valid retail barcodes (EAN-13, EAN-8, UPC-A)', () => {
    expect(parseScannedCode('5449000000996')).toEqual({ ok: true, gtin: '5449000000996' }); // Coca-Cola 330 ml
    expect(parseScannedCode('96385074')).toEqual({ ok: true, gtin: '96385074' }); // EAN-8
    expect(parseScannedCode(' 012000001291 ')).toEqual({ ok: true, gtin: '012000001291' }); // UPC-A, spaces trimmed
  });

  it('expands a short UPC-E code to the full UPC-A number', () => {
    expect(parseScannedCode('04252614')).toEqual({ ok: true, gtin: '042100005264' });
  });

  it('rejects a misread (wrong check digit) instead of finding the wrong product', () => {
    expect(parseScannedCode('5449000000997')).toEqual({ ok: false, reason: 'checksum' });
  });

  it('reads the product number from a GS1 Digital Link QR code', () => {
    expect(parseScannedCode('https://id.gs1.org/01/05449000000996')).toEqual({ ok: true, gtin: '5449000000996' });
    expect(parseScannedCode('https://brand.example/01/05449000000996/10/LOT42?s=1')).toEqual({ ok: true, gtin: '5449000000996' });
    expect(parseScannedCode('(01)05449000000996(17)271231')).toEqual({ ok: true, gtin: '5449000000996' });
  });

  it("says when a QR code doesn't identify a product", () => {
    expect(parseScannedCode('https://www.pepsi.com/promo')).toEqual({ ok: false, reason: 'notProduct' });
    expect(parseScannedCode('hello')).toEqual({ ok: false, reason: 'notProduct' });
    expect(parseScannedCode('12345')).toEqual({ ok: false, reason: 'format' });
    expect(parseScannedCode('   ')).toEqual({ ok: false, reason: 'empty' });
  });

  it('treats the 12- and 13-digit forms of a UPC as one product', () => {
    expect(productKey('012000001291')).toBe('0012000001291');
    expect(productKey('0012000001291')).toBe('0012000001291');
    expect(productKey('5449000000996')).toBe('5449000000996');
    expect(productKey('96385074')).toBe('96385074');
  });
});

describe('Open Food Facts products', () => {
  const coke = {
    code: '5449000000996', product_name: 'Coca-Cola Original', brands: 'Coca-Cola, The Coca-Cola Company', quantity: '330 ml',
    product_quantity: 330, product_quantity_unit: 'ml', serving_size: '1 can (330 ml)', serving_quantity: 330,
    nutriments: { 'energy-kcal_100g': 44, proteins_100g: 0, carbohydrates_100g: 10.9, fat_100g: 0 },
    image_front_small_url: 'https://images.openfoodfacts.org/x.jpg',
  };

  it('turns a complete product into something loggable, per 100 ml with real servings', () => {
    const f = fromOpenFoodFacts(coke, 'en');
    expect(f).toMatchObject({ source: 'off', barcode: '5449000000996', name: 'Coca-Cola Original', brand: 'Coca-Cola', unit: 'ml', missing: [] });
    expect(f.per100).toEqual({ kcal: 44, protein: 0, carbs: 10.9, fat: 0 });
    expect(f.servings[0]).toMatchObject({ key: 'label', label: '1 can (330 ml)', amount: 330 });
  });

  it('never treats a product with no nutrition as 0 kcal', () => {
    const pepsiUS = { code: '012000001291', product_name: 'Pepsi', brands: 'Pepsi', nutriments: { 'energy-kcal_100g': 0, energy_unit: 'kJ' } };
    expect(fromOpenFoodFacts(pepsiUS, 'en').per100).toBeNull();
    expect(fromOpenFoodFacts({ code: '1', product_name: 'X', nutriments: {} }, 'en').per100).toBeNull();
  });

  it('converts energy given only in kJ, and flags individual missing macros', () => {
    const f = fromOpenFoodFacts({ code: '1', product_name: 'Bar', nutriments: { energy_100g: 1674, proteins_100g: 20 } }, 'en');
    expect(f.per100?.kcal).toBe(400);
    expect(f.missing).toEqual(['carbs', 'fat']);
  });

  it('rejects impossible values', () => {
    expect(fromOpenFoodFacts({ code: '1', product_name: 'X', nutriments: { 'energy-kcal_100g': 4400 } }, 'en').per100).toBeNull();
  });

  it('prefers the Arabic name in Arabic, and falls back sensibly', () => {
    const p = { code: '1', product_name: 'Fresh Laban', product_name_ar: 'لبن طازج', brands: 'Almarai', nutriments: { 'energy-kcal_100g': 60, proteins_100g: 3, carbohydrates_100g: 4.5, fat_100g: 3 } };
    expect(fromOpenFoodFacts(p, 'ar').name).toBe('لبن طازج');
    expect(fromOpenFoodFacts({ ...p, product_name: '', product_name_ar: '' }, 'en').name).toBe('Almarai');
  });
});

describe('serving maths', () => {
  it('scales per-100 values to the amount eaten', () => {
    expect(nutritionFor({ kcal: 44, protein: 0, carbs: 10.9, fat: 0 }, 330)).toEqual({ kcal: 145, protein: 0, carbs: 36, fat: 0 });
    expect(nutritionFor({ kcal: 130, protein: 2.69, carbs: 28.17, fat: 0.28 }, 158)).toEqual({ kcal: 205, protein: 4.3, carbs: 44.5, fat: 0.4 });
  });
});

describe('search', () => {
  const foods: BuiltInFood[] = [
    { id: 'chicken-breast', fdcId: 1, name: 'Chicken breast, cooked', nameAr: 'صدر دجاج مطبوخ', words: 'chicken دجاج', unit: 'g', per100: { kcal: 165, protein: 31, carbs: 0, fat: 3.6 }, servings: [] },
    { id: 'chickpeas', fdcId: 2, name: 'Chickpeas, cooked', nameAr: 'حمص حب مطبوخ', words: 'garbanzo', unit: 'g', per100: { kcal: 164, protein: 8.9, carbs: 27.4, fat: 2.6 }, servings: [] },
    { id: 'cola', fdcId: 3, name: 'Cola, regular', nameAr: 'مشروب غازي كولا', words: 'pepsi coke بيبسي', unit: 'ml', per100: { kcal: 44, protein: 0, carbs: 10.8, fat: 0.3 }, servings: [] },
    { id: 'rice-white', fdcId: 4, name: 'White rice, cooked', nameAr: 'رز أبيض مطبوخ', words: 'rice ارز أرز', unit: 'g', per100: { kcal: 130, protein: 2.7, carbs: 28.2, fat: 0.3 }, servings: [] },
  ];
  const ids = (q: string) => searchBuiltIn(q, foods).map((f) => f.id);

  it('finds by name, by search word (pepsi → cola) and in Arabic', () => {
    expect(ids('pepsi')).toEqual(['cola']);
    expect(ids('بيبسي')).toEqual(['cola']);
    expect(ids('رز')).toEqual(['rice-white']);
    expect(ids('ارز')).toEqual(['rice-white']);
  });

  it('ranks word starts first and ignores case and spacing', () => {
    expect(ids('  CHICK ')).toEqual(['chicken-breast', 'chickpeas']);
    expect(ids('x')).toEqual([]);
    expect(ids('')).toEqual([]);
  });

  it('re-ranks database results so the name match beats a brand match', () => {
    const items = [{ name: 'Aquafina', brand: 'Pepsi' }, { name: 'Pepsi Max', brand: 'Pepsi' }, { name: 'Pepsi', brand: 'Pepsi' }];
    expect(rankByName('pepsi', items).map((i) => i.name)).toEqual(['Pepsi', 'Pepsi Max', 'Aquafina']);
  });
});

describe('nutrition data quality', () => {
  const base = { code: '6281007023504', product_name: 'Laban', brands: 'Almarai' };

  it('marks community data as community data, never as verified', () => {
    const f = fromOpenFoodFacts({ ...base, nutriments: { 'energy-kcal_100g': 43, proteins_100g: 3, carbohydrates_100g: 4.6, fat_100g: 1.5 } }, 'en');
    expect(f.meta).toMatchObject({ provider: 'off', verification: 'community', quality: 'complete', issues: [] });
  });

  it('flags calories that disagree with the macros (a per-serving value typed as per 100 g)', () => {
    const f = fromOpenFoodFacts({ ...base, nutriments: { 'energy-kcal_100g': 200, proteins_100g: 3, carbohydrates_100g: 4.6, fat_100g: 1.5 } }, 'en');
    expect(f.per100?.kcal).toBe(200); // the label's number is kept, not "corrected"
    expect(f.meta?.issues).toContain('energyMismatch');
    expect(f.meta?.quality).toBe('suspect');
  });

  it('converts kJ typed into the kcal field only when the macros confirm it', () => {
    // Babybel-style record: 1678 "kcal" is 401 kcal, which matches 22 g protein + 0 carbs + 35 g fat... roughly
    const kj = fromOpenFoodFacts({ ...base, nutriments: { 'energy-kcal_100g': 1678, proteins_100g: 22, carbohydrates_100g: 0.5, fat_100g: 34 } }, 'en');
    expect(kj.per100?.kcal).toBe(401);
    expect(kj.meta?.issues).toContain('energyUnitFixed');
    // Impossible and unconfirmed: no nutrition rather than a guess.
    expect(fromOpenFoodFacts({ ...base, nutriments: { 'energy-kcal_100g': 1678, proteins_100g: 2 } }, 'en').per100).toBeNull();
  });

  it('flags more than 100 g of macros per 100 g', () => {
    expect(validateNutrition({ kcal: 500, protein: 60, carbs: 60, fat: 5 }, [])).toContain('macroSum');
    expect(validateNutrition({ kcal: 44, protein: 0, carbs: 10.9, fat: 0 }, [])).toEqual([]);
    expect(validateNutrition({ kcal: 999, protein: 0, carbs: 0, fat: 0 }, ['protein'])).toEqual([]); // can't check with a macro unknown
  });

  it('keeps extra nutrients, unknown ones as unknown (never 0), sodium in mg', () => {
    const f = fromOpenFoodFacts({ ...base, nutriments: { 'energy-kcal_100g': 43, proteins_100g: 3, carbohydrates_100g: 4.6, fat_100g: 1.5, sugars_100g: 4.6, salt_100g: 0.1 } }, 'en');
    expect(f.extras).toEqual({ satFat: null, sugar: 4.6, fiber: null, sodiumMg: 40 });
  });

  it('keeps where the label stated its numbers, and source details', () => {
    const f = fromOpenFoodFacts(
      { ...base, nutrition_data_per: 'serving', last_modified_t: 1700000000, allergens_tags: ['en:milk'], countries_tags: ['en:saudi-arabia'], ingredients_text_ar: 'حليب', nutriments: { 'energy-kcal_100g': 43, proteins_100g: 3, carbohydrates_100g: 4.6, fat_100g: 1.5 } },
      'ar',
    );
    expect(f.meta).toMatchObject({ labelBasis: 'serving', allergens: ['milk'], countries: ['saudi-arabia'], ingredients: 'حليب', updatedAt: '2023-11-14T22:13:20.000Z' });
  });

  it('reads brands from the search service ("xx:" language tags)', () => {
    expect(fromOpenFoodFacts({ code: '1', product_name: 'Laban', brands: ['xx:Almarai', 'xx:المراعي'], nutriments: {} }, 'en').brand).toBe('Almarai');
  });
});

describe('nutrition maths for any amount', () => {
  it('scales per-100 values: 25 g protein per 100 g, 150 g eaten = 37.5 g', () => {
    expect(nutritionFor({ kcal: 400, protein: 25, carbs: 50, fat: 10 }, 150)).toEqual({ kcal: 600, protein: 37.5, carbs: 75, fat: 15 });
    expect(nutritionFor({ kcal: 44, protein: 0, carbs: 10.9, fat: 0 }, 660)).toEqual({ kcal: 290, protein: 0, carbs: 71.9, fat: 0 }); // 2 cans
  });

  it('scales extra nutrients and leaves unknown ones unknown', () => {
    expect(extrasFor({ satFat: 1, sugar: 4.6, fiber: null, sodiumMg: 40 }, 250)).toEqual({ satFat: 2.5, sugar: 11.5, fiber: null, sodiumMg: 100 });
  });
});

describe("the user's own products", () => {
  const entry = (o: Partial<FoodEntry>): FoodEntry => ({
    id: 'e', date: '2026-12-01', meal: 'lunch', name: 'Date bar', kcal: 180, protein: 4, carbs: 30, fat: 5, createdAt: '2026-12-01T10:00:00Z', ...o,
  });

  it('finds a barcode the user logged before, newest first, either UPC form', () => {
    const log = [entry({ id: 'a', barcode: '012000001291', createdAt: '2026-11-01T00:00:00Z' }), entry({ id: 'b', barcode: '0012000001291', createdAt: '2026-12-01T00:00:00Z' })];
    expect(loggedProduct('012000001291', log)?.id).toBe('b');
    expect(loggedProduct('5449000000996', log)).toBeNull();
  });

  it('turns a hand-entered product into "your product", logged as a whole portion', () => {
    const f = itemFromEntry(entry({ barcode: '6287014442772', source: 'manual' }), '');
    expect(f).toMatchObject({ portionOnly: true, barcode: '6287014442772', meta: { verification: 'user' } });
  });

  it('remembers the amount used last time', () => {
    const log = [entry({ barcode: '5449000000996', amount: 330, createdAt: '2026-11-01T00:00:00Z' }), entry({ id: 'n', barcode: '5449000000996', amount: 660 })];
    expect(lastAmount({ name: 'Coke', barcode: '5449000000996' }, log)).toBe(660);
    expect(lastAmount({ name: 'Other' }, log)).toBeNull();
  });
});

