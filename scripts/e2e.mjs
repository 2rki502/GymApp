// End-to-end smoke test of the main user flows at iPhone 15 Pro size.
// Usage: node scripts/e2e.mjs [baseUrl] [screenshotDir]
// Uses the locally installed Microsoft Edge or Chrome via playwright-core (no browser download).
import { chromium, webkit } from 'playwright-core';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';

const args = process.argv.slice(2).filter((a) => !a.startsWith('--'));
// Always use a trailing-slash root: under a sub-path (/GymApp/) the slash-less URL is
// outside the service worker's scope.
const BASE = (args[0] ?? 'http://localhost:5173').replace(/\/+$/, '');
const ROOT = `${BASE}/`;
const SHOTS = args[1] ?? 'e2e-shots';
mkdirSync(SHOTS, { recursive: true });

const errors = [];
let step = 0;
const results = [];

// E2E_BROWSER=webkit runs against Playwright's WebKit (Safari's engine);
// install it once with `npx playwright-core install webkit`.
const IS_WEBKIT = process.env.E2E_BROWSER === 'webkit' || process.argv.includes('--webkit');

async function launch() {
  if (IS_WEBKIT) return webkit.launch();
  for (const channel of ['msedge', 'chrome']) {
    try {
      return await chromium.launch({ channel });
    } catch {
      /* try next */
    }
  }
  throw new Error('No Edge/Chrome found');
}

const browser = await launch();
const ctx = await browser.newContext({
  viewport: { width: 393, height: 852 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
  userAgent:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  reducedMotion: 'reduce',
});
const page = await ctx.newPage();
// A 404 from the product database just means "not in the database" (expected when testing that).
const expected404 = (m) => /status of 404/.test(m.text()) && /openfoodfacts\.org\/api\/v2\/product\//.test(m.location()?.url ?? '');
page.on('console', (m) => m.type() === 'error' && !expected404(m) && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));

const shot = (name) => page.screenshot({ path: join(SHOTS, `${String(++step).padStart(2, '0')}-${name}.png`) });
async function check(name, fn) {
  try {
    await fn();
    results.push(['PASS', name]);
  } catch (e) {
    results.push(['FAIL', name, process.env.E2E_VERBOSE ? e.message : e.message.split('\n')[0]]);
    await shot(`FAIL-${name.replace(/\W+/g, '_')}`);
  }
}
// Tabs remember their last screen (iOS behaviour); a second tap pops to the tab root.
// Profile is not a tab: it opens from the avatar on Home.
const profile = async (homeLabel = 'Home') => {
  await tab(homeLabel);
  await page.locator('.avatar').click();
  await page.waitForTimeout(120);
};
const tab = async (label) => {
  const btn = page.locator('.tabbar').getByRole('button', { name: label });
  await btn.click();
  await page.waitForTimeout(120);
  await btn.click();
  await page.waitForTimeout(120);
};
const confirmAlert = (label) => page.locator('.alert-actions').getByRole('button', { name: label }).click();
const wait = (ms) => page.waitForTimeout(ms);

// Warm-up load (the dev server may optimise deps and reload once), then start clean.
await page.goto(ROOT);
await wait(2500);
await page.goto(ROOT);
await page.evaluate(() => localStorage.clear());
await page.goto(`${BASE}/?fresh=1`);

await check('nutrition onboarding calculates personal targets', async () => {
  await page.getByText(/your main goal/).waitFor();
  await shot('onboarding-goal');
  await page.getByRole('radio', { name: /Lose Weight/ }).click();
  await page.locator('.choice.is-on .choice-tag', { hasText: 'Primary' }).waitFor();
  await page.getByRole('button', { name: 'Continue' }).click();
  // Optional secondary goal: conflicting weight goals are hidden; "No secondary goal" is the default.
  await page.getByText('Add a secondary goal?').waitFor();
  for (const hidden of [/Gain Weight/, /Maintain Weight/, /^Lose Weight/]) {
    if (await page.getByRole('radio', { name: hidden }).count()) throw new Error(`conflicting goal offered: ${hidden}`);
  }
  if ((await page.getByRole('radio', { name: /No secondary goal/ }).getAttribute('aria-checked')) !== 'true') throw new Error('no secondary goal not preselected');
  await page.getByRole('radio', { name: /Improve Fitness/ }).click();
  await page.locator('.choice.is-on .choice-tag', { hasText: 'Secondary' }).waitFor();
  await shot('onboarding-goal2');
  await page.getByRole('button', { name: 'Continue' }).click();
  // Where you train, then home equipment (asked because "Both" includes home), then experience.
  await page.getByText('Where do you prefer to work out?').waitFor();
  await page.getByRole('radio', { name: /Both/ }).click();
  await shot('onboarding-place');
  await page.getByRole('button', { name: 'Continue' }).click();
  // Nothing selected is allowed (bodyweight only); bodyweight combines with any equipment.
  await page.locator('.gear-count.is-empty').waitFor();
  await page.getByRole('checkbox', { name: /Bodyweight/ }).click();
  for (const g of ['Dumbbells', 'Resistance bands', 'Pull-up bar']) await page.getByRole('checkbox', { name: g }).click();
  if ((await page.getByRole('checkbox', { name: /Bodyweight/ }).getAttribute('aria-checked')) !== 'true') throw new Error('equipment cleared bodyweight');
  await page.locator('.gear-count', { hasText: '4 selected' }).waitFor();
  await shot('onboarding-gear');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: /Intermediate/ }).click();
  await page.getByRole('button', { name: 'Continue' }).click();
  // Training split is required; training at both places offers a gym or a home plan.
  await page.getByRole('tab', { name: 'Gym plan' }).waitFor();
  // The level's program is recommended first.
  await page.locator('.choice').first().getByText('Recommended').waitFor();
  // Push/Pull/Legs starts with Push today.
  await page.getByRole('radio', { name: /Push \/ Pull \/ Legs/ }).click();
  await page.locator('.week-plan').waitFor();
  await shot('onboarding-split');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: 'Male', exact: true }).click();
  await page.getByLabel('Age (years)').fill('30');
  await shot('onboarding-about');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByLabel('Height (cm)').fill('180');
  await page.getByLabel('Current weight (kg)').fill('80');
  await shot('onboarding-body');
  await page.getByRole('button', { name: 'Continue' }).click();
  await page.getByRole('radio', { name: /Moderately active/ }).click();
  await shot('onboarding-activity');
  await page.getByRole('button', { name: 'Continue' }).click();
  // Mifflin-St Jeor: 1780 kcal x 1.55 activity x 0.8 (lose, the primary goal) = 2,210 kcal.
  // Protein blends 70% lose (2 g/kg) with 30% fitness (1.6 g/kg): 1.88 x 80 = 150 g.
  await page.locator('.targets-kcal').getByText('2,210').waitFor();
  await page.locator('.targets-macros').getByText('150').waitFor();
  await shot('onboarding-result');
  await page.getByRole('button', { name: 'Start Tracking' }).click();
  // Onboarding lands on Home with today's workout and the nutrition card.
  await page.locator('.today h2').getByText('Push', { exact: true }).waitFor();
  await page.locator('.nut-home').getByText('2,210').waitFor();
  await shot('home-after-onboarding');
  await page.locator('.nut-home').click();
  await page.locator('.kcal-big').getByText('2,210').waitFor();
  await shot('nutrition-empty');
});

await check('log food and see consumed and remaining', async () => {
  // Add Food opens the food search; typing your own values is "Enter manually".
  await page.getByRole('button', { name: 'Add Food' }).first().click();
  await page.getByRole('button', { name: 'Enter manually' }).click();
  await page.getByPlaceholder('e.g. Chicken and rice').fill('Chicken and rice');
  await page.getByLabel('Protein (g)').fill('40');
  await page.getByLabel('Carbs (g)').fill('60');
  await page.getByLabel('Fat (g)').fill('10');
  await shot('food-sheet');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Food added').waitFor();
  // 40x4 + 60x4 + 10x9 = 490 kcal eaten, 1,720 left.
  await page.locator('.kcal-big').getByText('1,720').waitFor();
  await page.getByText('110 g left').waitFor();
  await shot('nutrition-logged');
});

await check('changing the goal recalculates targets', async () => {
  await page.getByRole('button', { name: /Edit Plan/ }).click();
  // The sheet has a primary goal list and a secondary goal list; change the primary goal.
  await page.locator('.sheet').getByRole('radiogroup', { name: 'Primary goal' }).getByRole('radio', { name: /Build Muscle/ }).click();
  // Improve Fitness stays as the secondary goal (it combines with Build Muscle).
  await page.locator('.sheet').getByRole('radiogroup', { name: 'Secondary goal' }).getByRole('radio', { name: /Improve Fitness/, checked: true }).waitFor();
  await wait(200);
  await shot('plan-sheet');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Targets updated').waitFor();
  // 2,759 x 1.1 = 3,030 target, minus 490 eaten.
  await page.locator('.kcal-big').getByText('2,540').waitFor();
  await tab('Home');
  await page.locator('.nut-home').getByText('2,540').waitFor();
});

await check('search a common food and log a serving', async () => {
  await tab('Nutrition');
  await page.getByRole('button', { name: 'Add Food' }).first().click();
  await page.getByPlaceholder('Search foods and products').fill('rice');
  await page.locator('.ff-row', { hasText: 'White rice, cooked' }).click();
  await page.getByRole('radio', { name: '1 cup (158 g)' }).waitFor();
  await page.locator('.ff-kcal-big').getByText('205').waitFor();
  await shot('food-detail');
  await page.locator('.ff-add').click();
  await page.getByText('Food added').waitFor();
  // 2,540 left before; a cup of cooked rice is 205 kcal (USDA).
  await page.locator('.kcal-big').getByText('2,335').waitFor();
  await page.getByText('1 cup (158 g)').first().waitFor();
  await tab('Home');
});

await check('scan a product barcode, log it, scan the next; favourites and quick add', async () => {
  // The product database is stubbed so the flow doesn't depend on the network.
  const laban = {
    code: '6281007023504', product_name: 'Almarai fresh laban low fat', product_name_ar: 'لبن المراعي قليل الدسم', brands: 'Almarai',
    quantity: '1 L', product_quantity: 1000, product_quantity_unit: 'ml', serving_size: '200 ml', serving_quantity: 200,
    nutriments: { 'energy-kcal_100g': 43, proteins_100g: 3.2, carbohydrates_100g: 4.7, fat_100g: 1.3, sugars_100g: 4.7, salt_100g: 0.13 },
  };
  let requests = 0;
  await page.route('https://world.openfoodfacts.org/api/v2/product/**', (route) => {
    requests++;
    const known = route.request().url().includes('6281007023504');
    return route.fulfill({ status: known ? 200 : 404, contentType: 'application/json', headers: { 'access-control-allow-origin': '*' }, body: JSON.stringify(known ? { status: 1, product: laban } : { status: 0 }) });
  });
  await tab('Nutrition');
  await page.getByRole('button', { name: 'Add Food' }).first().click();
  await page.getByRole('button', { name: 'Scan a barcode or QR code' }).click();
  const lookUp = async (code) => {
    await page.getByLabel('Or type the barcode number').fill(code);
    await page.getByRole('button', { name: 'Look up' }).click();
  };
  await lookUp('6281007023504');
  await page.getByRole('heading', { name: 'Almarai fresh laban low fat' }).waitFor();
  // Per serving: 200 ml of 43 kcal/100 ml = 86 kcal; the source is shown honestly.
  await page.locator('.ff-kcal-big').getByText('86').waitFor();
  await page.getByText(/entered by the community/).waitFor();
  await page.getByRole('button', { name: 'Add to favourites' }).click();
  await shot('food-scanned-detail');
  await page.locator('.ff-add').click();
  // Straight back to the scanner for the next item.
  await page.getByText('Added. Scan the next item').waitFor();
  await page.getByLabel('Or type the barcode number').waitFor();
  // The same barcode again: answered from the cache, no second request.
  await lookUp('6281007023504');
  await page.getByRole('heading', { name: 'Almarai fresh laban low fat' }).waitFor();
  if (requests !== 1) throw new Error(`expected 1 product request, got ${requests}`);
  await page.getByRole('button', { name: /Back/ }).first().click();
  // An unknown barcode offers ways forward, not just an error.
  await page.getByRole('button', { name: 'Scan a barcode or QR code' }).click();
  await lookUp('6287014442772');
  await page.getByText('Enter it from the label').waitFor();
  await page.getByText('Search by name or brand').waitFor();
  await shot('food-not-found');
  await page.getByRole('button', { name: /Back/ }).first().click();
  // Favourites, and one-tap "log it again" from Recent.
  await page.locator('.ff-section', { hasText: 'Favourites' }).getByText('Almarai fresh laban low fat').waitFor();
  await page.getByRole('button', { name: 'Add Almarai fresh laban low fat again, same amount' }).click();
  await page.getByText(/Almarai fresh laban low fat added to/).waitFor();
  await shot('food-finder-favourites');
  await page.getByRole('button', { name: 'Cancel' }).first().click();
  await page.unroute('https://world.openfoodfacts.org/api/v2/product/**');
  await tab('Home');
});

await check('home shows today from the split picked in onboarding', async () => {
  await page.getByRole('button', { name: /Start Workout/ }).waitFor();
  await shot('home-today-split');
});

await check('library lists gym exercises and opens detail', async () => {
  await tab('Library');
  await page.getByRole('button', { name: /Barbell Bench Press/ }).first().click();
  await page.getByText('How to perform').waitFor();
  await page.getByText('Common mistakes').waitFor();
  await shot('exercise-detail');
  await page.getByRole('button', { name: /Back to Library/ }).click();
});

await check('library home section shows routines', async () => {
  await page.getByRole('tab', { name: 'Home' }).click();
  await page.locator('.lib-section', { hasText: 'Routines' }).waitFor();
  await shot('library-home');
  // Muscle-based names and categories at home, and a full-body stretch.
  await page.getByRole('button', { name: /Bodyweight Chest/ }).waitFor();
  await page.locator('.tpl-card', { hasText: 'HIIT Express' }).locator('.tpl-kind', { hasText: 'Cardio' }).waitFor();
  await page.getByRole('button', { name: /Full Body Stretching/ }).first().click();
  await page.getByText('Cat-Cow').waitFor();
  await page.getByRole('button', { name: /Back to Library/ }).click();
  await page.getByRole('button', { name: /HIIT Express/ }).click();
  await page.getByRole('button', { name: /Save/ }).click();
  await page.getByText('Saved to My Routines').waitFor();
  await page.getByRole('button', { name: /Back to Library/ }).click();
});

await check('home library filters by muscle, shows levels and alternatives', async () => {
  // Gym exercises you can do at home (Lateral Raise) appear alongside home-only ones.
  await page.locator('.chips').getByRole('tab', { name: 'Shoulders', exact: true }).click();
  await page.getByRole('button', { name: /Lateral Raise/ }).first().waitFor();
  await page.getByRole('button', { name: /Wall Handstand Hold/ }).waitFor();
  await shot('library-home-shoulders');
  await page.locator('.chips').getByRole('tab', { name: 'Arms', exact: true }).click();
  const towel = page.locator('.lib-card', { hasText: 'Towel Bicep Curl' });
  if ((await towel.locator('.lib-level').innerText()) !== 'Beginner') throw new Error('missing level badge');
  await towel.click();
  await page.getByRole('heading', { name: 'Alternatives' }).waitFor();
  await page.evaluate(() => document.querySelector('.screen')?.scrollTo(0, 99999));
  await wait(200);
  await shot('exercise-alternatives');
  await page.locator('.alt-row', { hasText: 'Chin-Up' }).click();
  await page.locator('h1.guide-title', { hasText: 'Chin-Up' }).waitFor();
  // Back returns to the exercise you came from, then to the library.
  await page.getByRole('button', { name: /Back to Towel Bicep Curl/ }).click();
  await page.locator('h1.guide-title', { hasText: 'Towel Bicep Curl' }).waitFor();
  await page.getByRole('button', { name: /Back to Library/ }).click();
  await page.locator('.chips').getByRole('tab', { name: 'All muscles' }).click();
  // Routines tab groups the programs by level.
  await page.locator('.chips').getByRole('tab', { name: 'Routines', exact: true }).click();
  await page.getByRole('heading', { name: 'Advanced' }).waitFor();
  await page.getByRole('button', { name: /Advanced Calisthenics/ }).waitFor();
  await shot('library-home-routines');
  await page.locator('.chips').getByRole('tab', { name: 'All', exact: true }).click();
});

await check('add another program from split presets', async () => {
  await tab('Workouts');
  await page.getByRole('tab', { name: 'Splits' }).click();
  // Training at both places lists gym and home versions of each program.
  await page.getByRole('heading', { name: 'At home' }).waitFor();
  await page.getByRole('button', { name: /Upper \/ Lower/ }).first().click();
  await confirmAlert('Add Program');
  await page.getByText('Active', { exact: true }).waitFor();
  await shot('splits');
});

await check('create a routine with the editor', async () => {
  await page.getByRole('tab', { name: 'Routines' }).click();
  await page.getByRole('button', { name: 'New routine' }).click();
  await page.getByLabel('Routine name').fill('Arms Day');
  await page.getByRole('button', { name: /Add Exercises/ }).click();
  await page.getByPlaceholder('Search exercises').fill('curl');
  await page.locator('.picker-item').first().click();
  await page.locator('.picker-item').nth(1).click();
  await page.getByRole('button', { name: /Add 2 exercises/ }).click();
  await wait(350);
  await shot('routine-editor');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Arms Day').waitFor();
  await shot('routines');
});

await check('log a full live workout', async () => {
  await tab('Home');
  await shot('home-today');
  await page.getByRole('button', { name: /Quick Start|Start Workout|Start an Extra Workout/ }).first().click();
  await page.locator('.session').waitFor();
  if ((await page.locator('.ex-block').count()) === 0) {
    await page.getByRole('button', { name: /Add Exercise/ }).click();
    await page.getByPlaceholder('Search exercises').fill('bench press');
    await page.locator('.picker-item').first().click();
    await page.getByRole('button', { name: /Add 1 exercise/ }).click();
    await wait(350);
  }
  const block = page.locator('.ex-block').first();
  const kindIsWeight = (await block.locator('input[aria-label$="weight"]').count()) > 0;
  if (kindIsWeight) await block.locator('input[aria-label$="weight"]').first().fill('60');
  await block.locator('input[aria-label$="reps"], input[aria-label$="seconds"]').first().fill('8');
  await block.getByRole('button', { name: 'Complete set' }).first().click();
  await page.locator('.rest-panel').waitFor();
  await shot('session-rest');
  // validation: completing an empty set without hints should be rejected
  await block.getByRole('button', { name: 'Add Set' }).click();
  await page.getByRole('button', { name: 'Skip' }).click();
  await shot('session-sets');
  await page.getByRole('button', { name: 'Minimise workout' }).click();
  await page.locator('.mini-bar').waitFor();
  await shot('mini-bar');
  await page.locator('.mini-bar').click();
  await page.getByRole('button', { name: 'Finish' }).click();
  await confirmAlert('Finish');
  await page.getByText('Workout complete').waitFor();
  await shot('summary');
  await page.locator('.sheet').getByRole('button', { name: 'Done' }).click();
});

await check('history shows the workout and detail opens', async () => {
  await tab('Workouts');
  await page.getByRole('tab', { name: 'History' }).click();
  await page.locator('.history-card').first().click();
  await page.getByText('Duration').first().waitFor();
  await shot('workout-detail');
  await page.getByRole('button', { name: 'Edit', exact: true }).click();
  await page.getByText('Edit Workout').first().waitFor();
  await shot('workout-edit');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Workout updated').waitFor();
});

await check('log body weight', async () => {
  await tab('Progress');
  await page.getByRole('tab', { name: 'Body' }).click();
  await page.getByRole('button', { name: 'Log body weight' }).click();
  await page.getByLabel(/Weight in/).fill('82.4');
  await page.getByRole('button', { name: 'Save', exact: true }).click();
  await page.getByText('Weight logged').waitFor();
});

await check('data persists across reload', async () => {
  await page.goto(`${BASE}/?reload=1`);
  await tab('Workouts');
  await page.getByRole('tab', { name: 'History' }).click();
  await page.locator('.history-card').first().waitFor();
});

await check('load sample data from profile', async () => {
  await profile();
  await page.getByRole('button', { name: /Load sample data/ }).click();
  await confirmAlert('Load Sample');
  await page.getByText('Sample data loaded').waitFor();
  await wait(400);
  await shot('home-sample');
  await page.evaluate(() => document.querySelector('.screen')?.scrollTo(0, 99999));
  await wait(300);
  await shot('home-sample-bottom');
});

await check('progress overview / body / strength render charts', async () => {
  await tab('Progress');
  await page.getByRole('tab', { name: 'Overview' }).click();
  await page.locator('.chart svg').first().waitFor();
  await shot('progress-overview');
  await page.getByRole('tab', { name: 'Body' }).click();
  await page.locator('.chart svg path').first().waitFor();
  await shot('progress-body');
  await page.getByRole('tab', { name: 'Strength' }).click();
  await page.locator('.strength-item').first().click();
  await page.locator('.chart svg path').first().waitFor();
  await shot('exercise-progress');
});

await check('live session shows previous hints and a PR badge', async () => {
  // Start from a routine (works on any weekday; Home may show a rest day).
  await tab('Workouts');
  await page.getByRole('tab', { name: 'Routines' }).click();
  await page.locator('.routine-card').first().getByRole('button', { name: /Start/ }).click();
  await page.locator('.session').waitFor();
  const block = page.locator('.ex-block').first();
  const prev = await block.locator('.set-prev').first().innerText();
  if (!/×/.test(prev)) throw new Error(`no previous hint, got "${prev}"`);
  // Complete set 1 from hints alone (placeholder values), then beat the PR on set 2.
  await block.getByRole('button', { name: 'Complete set' }).first().click();
  await block.locator('input[aria-label$="weight"]').nth(1).fill('250');
  await block.locator('input[aria-label$="reps"]').nth(1).fill('5');
  await block.getByRole('button', { name: 'Complete set' }).first().click();
  await block.getByText('PR', { exact: true }).waitFor();
  await page.getByRole('button', { name: 'Skip' }).click();
  await shot('session-pr');
  // The guide opens as a sheet without leaving the session.
  await block.locator('.ex-head-main').click();
  await page.locator('.sheet').getByText('How to perform').waitFor();
  await page.locator('.sheet').getByRole('button', { name: 'Done' }).click();
  await wait(350);
  await page.getByRole('button', { name: 'Discard Workout' }).click();
  await confirmAlert('Discard');
  await page.locator('.session').waitFor({ state: 'detached' });
});

await check('progress photo upload, view and compare', async () => {
  await tab('Progress');
  await page.getByRole('tab', { name: 'Photos' }).click();
  for (let i = 0; i < 2; i++) {
    await page.locator('input[type=file]').setInputFiles('public/icons/icon-512.png');
    await page.getByText('New Photo').waitFor();
    await page.locator('.sheet').getByRole('button', { name: 'Save' }).click();
    await page.getByText('Photo saved').waitFor();
    await wait(400);
  }
  await page.locator('.photo-cell img').first().waitFor();
  await shot('photos');
  await page.getByRole('button', { name: /Compare/ }).click();
  await page.locator('.photo-cell').nth(0).click();
  await page.locator('.photo-cell').nth(1).click();
  await page.getByRole('button', { name: 'Compare Photos' }).click();
  await page.getByText(/days? apart/).waitFor();
  await shot('photo-compare');
  await page.locator('.sheet').getByRole('button', { name: 'Done' }).click();
  await wait(350);
  await page.locator('.photo-cell').first().click();
  await page.getByRole('button', { name: 'Delete photo' }).click();
  await confirmAlert('Delete');
  await wait(400);
  if ((await page.locator('.photo-cell').count()) !== 1) throw new Error('photo not deleted');
});

await check('swipe to delete a body-weight entry', async () => {
  await page.getByRole('tab', { name: 'Body' }).click();
  const rows = page.locator('.swipe');
  const before = await rows.first().innerText();
  const box = await rows.first().boundingBox();
  const y = box.y + box.height / 2;
  const x0 = box.x + box.width - 30;
  if (IS_WEBKIT) {
    // Playwright can't inject native touches into WebKit; dispatch touch-type PointerEvents instead.
    await page.evaluate(
      async ({ x0, y }) => {
        const el = document.elementFromPoint(x0, y);
        const fire = (type, x) =>
          el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: 7, pointerType: 'touch', clientX: x, clientY: y, isPrimary: true }));
        fire('pointerdown', x0);
        for (let dx = 10; dx <= 140; dx += 10) {
          fire('pointermove', x0 - dx);
          await new Promise((r) => setTimeout(r, 16));
        }
        fire('pointerup', x0 - 140);
      },
      { x0, y },
    );
  } else {
    // Real touch events via CDP, like a finger on iPhone.
    const cdp = await ctx.newCDPSession(page);
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y }] });
    for (let dx = 10; dx <= 140; dx += 10) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 - dx, y: y + 1 }] });
      await wait(16);
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  }
  await wait(400);
  await shot('swiped');
  await rows.first().getByRole('button', { name: 'Delete' }).click();
  await wait(200);
  const after = await rows.first().innerText();
  if (after === before) throw new Error('entry was not deleted');
});

await check('exercise picker search has an empty state', async () => {
  await tab('Workouts');
  await page.getByRole('tab', { name: 'Routines' }).click();
  await page.getByRole('button', { name: 'New routine' }).click();
  await page.getByRole('button', { name: /Add Exercises/ }).click();
  await page.getByPlaceholder('Search exercises').fill('zzzz');
  await page.getByText(/No exercises match/).waitFor();
  await page.locator('.sheet').getByRole('button', { name: 'Cancel' }).click();
  await wait(300);
  await page.getByRole('button', { name: 'Cancel' }).click();
});

await check('switch to Arabic (RTL) and back', async () => {
  await profile();
  await page.getByRole('tab', { name: 'العربية' }).click();
  await page.getByText('التفضيلات').waitFor();
  const dir = await page.evaluate(() => `${document.documentElement.lang}/${document.documentElement.dir}`);
  if (dir !== 'ar/rtl') throw new Error(`expected ar/rtl, got ${dir}`);
  // Navigation labels and library content are translated.
  await page.locator('.tabbar').getByRole('button', { name: 'المكتبة' }).click();
  await page.getByText('بنش برس بالبار').first().waitFor();
  // Home library, its filters, levels and alternatives are translated too.
  await page.getByRole('tab', { name: 'المنزل' }).click();
  await page.locator('.chips').getByRole('tab', { name: 'الذراعان', exact: true }).click();
  await page.locator('.lib-card', { hasText: 'بايسبس بالمنشفة' }).click();
  await page.getByRole('heading', { name: 'بدائل' }).waitFor();
  await page.evaluate(() => document.querySelector('.screen')?.scrollTo(0, 99999));
  await wait(200);
  await shot('arabic-alternatives');
  // Survives a reload (applied before first paint).
  await page.goto(`${BASE}/?ar=1`);
  const dir2 = await page.evaluate(() => document.documentElement.dir);
  if (dir2 !== 'rtl') throw new Error('direction not restored after reload');
  await shot('arabic');
  await profile('الرئيسية');
  await page.getByRole('tab', { name: 'English' }).click();
  await page.getByText('Preferences', { exact: true }).waitFor();
});

await check('switch to imperial units', async () => {
  await profile();
  await page.getByRole('tab', { name: 'lb · in' }).click();
  await shot('profile');
  await tab('Home');
  await page.getByText(/lb/).first().waitFor();
  await profile();
  await page.getByRole('tab', { name: 'kg · cm' }).click();
});

await check('workout preferences personalise the whole app', async () => {
  const libSearch = async (q) => {
    await page.getByPlaceholder('Search exercises or muscles').fill(q);
    await wait(150);
  };
  const libHas = (name) => page.locator('.lib-card', { has: page.locator('.lib-name', { hasText: new RegExp(`^${name}$`) }) }).count();
  const workoutsBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('forge:data')).state.workouts.length);
  const routinesBefore = await page.evaluate(() => JSON.parse(localStorage.getItem('forge:data')).state.routines.length);

  // Settings → Workout Preferences → train at home only.
  await profile();
  await page.locator('.group-title', { hasText: 'Workout Preferences' }).waitFor();
  await shot('profile-workout-prefs');
  await page.getByRole('button', { name: /Where you train/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /At Home/ }).click();
  await page.getByText('Workout preferences updated').waitFor();
  // Gym programs in saved routines don't fit at home: the user is told, nothing is changed yet.
  await page.getByText("Some routines don't fit").waitFor();
  await confirmAlert('Review swaps');
  await page.locator('.conflict-item').first().waitFor();
  await shot('routine-check');
  const first = await page.locator('.conflict-item strong').first().innerText();
  await page.locator('.conflict-item').first().locator('.swap-chip').first().click();
  await page.getByText(new RegExp(`Swapped ${first} for`)).waitFor();
  await page.locator('.sheet', { hasText: 'Routine check' }).getByRole('button', { name: 'Done' }).click();
  await wait(350);

  // Library: one Home section, filtered by equipment; gym machines and barbell lifts are gone.
  await tab('Library');
  if (await page.getByRole('tab', { name: 'Gym', exact: true }).count()) throw new Error('gym section still shown');
  await page.locator('.env-line', { hasText: 'Home' }).waitFor();
  await libSearch('bench press');
  if (await libHas('Barbell Bench Press')) throw new Error('barbell bench press shown at home without a barbell');
  await libSearch('pulldown');
  if (await libHas('Lat Pulldown')) throw new Error('cable lat pulldown shown at home');
  if (!(await libHas('Band Lat Pulldown'))) throw new Error('band pulldown missing');
  await libSearch('pull-up');
  if (!(await libHas('Pull-Up'))) throw new Error('pull-up missing with a pull-up bar');
  await libSearch('');
  await shot('library-home-only');

  // Bodyweight only: pull-ups and dumbbell work disappear, push-ups stay.
  await page.locator('.env-line').click();
  for (const g of ['Dumbbells', 'Resistance bands', 'Pull-up bar']) await page.locator('.sheet').getByRole('checkbox', { name: g }).click();
  await page.locator('.sheet').getByRole('button', { name: 'Save' }).click();
  await page.getByText('Workout preferences updated').waitFor();
  if (await page.locator('.alert-actions').count()) await confirmAlert('Later');
  await wait(300);
  await libSearch('pull-up');
  if (await libHas('Pull-Up')) throw new Error('pull-up shown without a bar');
  await libSearch('push-up');
  if (!(await libHas('Push-Up'))) throw new Error('push-up missing');
  await libSearch('');
  if (await page.locator('.chips').getByRole('tab', { name: 'Dumbbell & Kettlebell' }).count()) throw new Error('dumbbell group shown without dumbbells');

  // The picker for custom workouts follows the same rules.
  await tab('Workouts');
  await page.getByRole('tab', { name: 'Routines' }).click();
  await page.locator('.wk-compat').waitFor();
  await shot('routines-misfit');
  await page.getByRole('button', { name: 'New routine' }).click();
  await page.getByRole('button', { name: /Add Exercises/ }).click();
  await page.getByPlaceholder('Search exercises').fill('leg press');
  await page.getByText(/No exercises match/).waitFor();
  await page.locator('.sheet').getByRole('button', { name: 'Cancel' }).click();
  await wait(300);
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Programs are rebuilt for bodyweight at home.
  await page.getByRole('tab', { name: 'Splits' }).click();
  await page.getByRole('button', { name: /4-Day Muscle Plan/ }).waitFor();
  if (await page.getByRole('heading', { name: 'At the gym' }).count()) throw new Error('gym programs shown to a home user');
  // Home workouts use one simple category each: never gym terms, never a pair like "Chest & Back".
  const homePlan = page.getByRole('button', { name: /4-Day Muscle Plan/ });
  const fourDay = await homePlan.locator('.wk-names i').allTextContents();
  if (fourDay.join() !== 'Chest,Back,Shoulders,Legs') throw new Error(`4-day plan workouts: ${fourDay.join()}`);
  const homeNames = (await page.locator('.preset .wk-names i').allTextContents()).join(' | ');
  if (/\b(Push|Pull|Upper|Lower)\b|&(?! Mobility)/.test(homeNames)) throw new Error(`combined or gym names at home: ${homeNames}`);
  await shot('splits-home-names');
  // The schedule editor offers every home category as its own option (nothing is saved here).
  await page.getByRole('button', { name: 'New split' }).click();
  const options = await page.locator('select.day-select').first().locator('optgroup[label="Home workouts"] option').allTextContents();
  const want = ['Chest', 'Back', 'Shoulders', 'Arms', 'Core', 'Legs', 'Glutes', 'Full Body', 'Cardio', 'Stretching & Mobility'];
  if (want.some((n) => !options.includes(n))) throw new Error(`schedule editor categories: ${options.join()}`);
  await shot('split-editor-categories');
  await page.getByRole('button', { name: 'Cancel' }).click();

  // Saved across a reload; history and routines untouched.
  await page.goto(`${BASE}/?prefs=1`);
  await tab('Library');
  await page.locator('.env-line', { hasText: 'Bodyweight only' }).waitFor();
  const state = await page.evaluate(() => JSON.parse(localStorage.getItem('forge:data')).state);
  if (state.settings.workoutPlace !== 'home' || state.settings.homeGear.join() !== 'none') throw new Error('preferences not saved');
  if (state.workouts.length !== workoutsBefore || state.routines.length !== routinesBefore) throw new Error('history or routines changed');

  // Back to both places with the original equipment for the remaining checks.
  await profile();
  await page.getByRole('button', { name: /Where you train/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /Both/ }).click();
  await page.getByText('Workout preferences updated').waitFor();
  if (await page.locator('.alert-actions').count()) await confirmAlert('Later');
  await page.getByRole('button', { name: /Home equipment/ }).click();
  for (const g of ['Dumbbells', 'Resistance bands', 'Pull-up bar']) await page.locator('.sheet').getByRole('checkbox', { name: g }).click();
  await page.locator('.sheet').getByRole('button', { name: 'Save' }).click();
  await page.getByText('Workout preferences updated').waitFor();
  if (await page.locator('.alert-actions').count()) await confirmAlert('Later');
});

await check('fitness goals in Settings shape the app', async () => {
  const saved = () => page.evaluate(() => JSON.parse(localStorage.getItem('forge:data')).state);
  const workoutsBefore = (await saved()).workouts.length;
  await profile();
  await page.locator('.group-title', { hasText: 'Fitness Goals' }).waitFor();
  await shot('profile-goals');
  // Remove the secondary goal, then add one again.
  await page.getByRole('button', { name: /Secondary goal/ }).click();
  // Build Muscle (primary) combines with every other goal, including weight goals.
  for (const g of [/Gain Weight/, /Maintain Weight/, /Lose Weight/, /Improve Fitness/]) await page.locator('.sheet').getByRole('radio', { name: g }).waitFor();
  await shot('goal2-sheet');
  await page.locator('.sheet').getByRole('radio', { name: /No secondary goal/ }).click();
  await page.getByText('Goals updated').waitFor();
  await page.getByRole('button', { name: /Secondary goal\s*Add/ }).waitFor();
  if ((await saved()).nutrition.secondaryGoal !== null) throw new Error('secondary goal not removed');
  await wait(350);
  await page.getByRole('button', { name: /Secondary goal/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /Lose Weight/ }).click();
  await page.getByText('Goals updated').waitFor();
  await wait(350);
  // A new primary goal that conflicts drops the secondary goal (Gain Weight + Lose Weight can't coexist).
  await page.getByRole('button', { name: /Primary goal/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /Gain Weight/ }).click();
  await page.getByText('Lose Weight no longer fits your main goal, so it was removed.').waitFor();
  let st = await saved();
  if (st.nutrition.goal !== 'gain' || st.nutrition.secondaryGoal !== null) throw new Error('conflicting goals saved');
  await wait(350);
  // Settle on Improve Fitness + Build Muscle.
  await page.getByRole('button', { name: /Primary goal/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /Improve Fitness/ }).click();
  await wait(350);
  await page.getByRole('button', { name: /Secondary goal/ }).click();
  await page.locator('.sheet').getByRole('radio', { name: /Build Muscle/ }).click();
  await wait(350);
  // Bodyweight training can be switched off and on without touching the equipment.
  const sw = page.getByRole('switch', { name: 'Bodyweight training' });
  await sw.click();
  if ((await saved()).settings.homeGear.includes('none')) throw new Error('bodyweight not switched off');
  await sw.click();
  st = await saved();
  if (!st.settings.homeGear.includes('none') || !st.settings.homeGear.includes('dumbbells')) throw new Error('bodyweight toggle changed equipment');
  // Home shows progress for both goals, primary first.
  await tab('Home');
  await page.locator('.focus-row.is-primary', { hasText: 'Improve Fitness' }).waitFor();
  await page.locator('.focus-row.is-secondary', { hasText: 'Build Muscle' }).waitFor();
  await shot('home-focus');
  // Programs are tuned for the goals: conditioning finishers, and the recommendation follows them.
  await tab('Workouts');
  await page.getByRole('tab', { name: 'Splits' }).click();
  await page.locator('.plan-tuned', { hasText: 'Improve Fitness + Build Muscle' }).waitFor();
  await shot('splits-tuned');
  // Kept after a reload; history untouched.
  await page.goto(`${BASE}/?goals=1`);
  await page.locator('.focus-row.is-primary', { hasText: 'Improve Fitness' }).waitFor();
  st = await saved();
  if (st.nutrition.goal !== 'fitness' || st.nutrition.secondaryGoal !== 'muscle') throw new Error('goals not saved');
  if (st.workouts.length !== workoutsBefore) throw new Error('history changed');
});

await check('library animation is drawn', async () => {
  await tab('Library');
  await page.getByRole('tab', { name: 'Gym' }).click();
  await page.locator('.lib-card').nth(3).click();
  // The figure is drawn from body parts, the target muscles are tinted, and it actually moves.
  const parts = await page.locator('.guide-anim svg .fig-part').count();
  if (parts < 15) throw new Error(`figure has ${parts} body parts`);
  if ((await page.locator('.guide-anim svg .fig-part.is-focus').count()) < 1) throw new Error('target muscles not highlighted');
  const pose = () => page.locator('.guide-anim svg').innerHTML();
  // Reduced motion (this suite's default) holds the working position…
  const still = await pose();
  await page.waitForTimeout(500);
  if ((await pose()) !== still) throw new Error('figure moves despite reduced motion');
  // …otherwise it animates.
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.reload();
  await page.locator('.guide-anim svg .fig-part').first().waitFor();
  const a = await pose();
  await page.waitForTimeout(700);
  const moved = (await pose()) !== a;
  await page.emulateMedia({ reducedMotion: 'reduce' });
  if (!moved) throw new Error(`${await page.locator('h1.guide-title').innerText()}: figure is not animating`);
  await shot('exercise-anim');
});

// Only meaningful against a production build (service worker is disabled in dev).
if (process.env.E2E_OFFLINE || process.argv.includes('--offline')) {
  await check('works offline after first load (service worker)', async () => {
    await page.goto(ROOT);
    const ready = await page.evaluate(() =>
      Promise.race([navigator.serviceWorker.ready.then(() => true), new Promise((r) => setTimeout(() => r(false), 10_000))]),
    );
    if (!ready) throw new Error('service worker never became ready');
    await page.goto(ROOT); // now controlled by the SW, assets cached
    await wait(800);
    await ctx.setOffline(true);
    await page.goto(`${BASE}/#/library`);
    await page.getByText('Library').first().waitFor();
    await page.locator('.lib-card').first().waitFor();
    await shot('offline');
    await ctx.setOffline(false);
  });
}

await browser.close();

for (const r of results) console.log(r.join('  '));
if (errors.length) {
  console.log('\nConsole errors:');
  for (const e of [...new Set(errors)]) console.log(' -', e);
}
const failed = results.filter((r) => r[0] === 'FAIL').length;
console.log(`\n${results.length - failed}/${results.length} flows passed, ${errors.length} console errors`);
process.exit(failed || errors.length ? 1 : 0);
