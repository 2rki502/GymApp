# Forge — Workout Tracker

An iPhone-first fitness PWA: log workouts set by set, follow a weekly split, track PRs,
body weight, measurements and progress photos. Installable to the home screen and works offline.

## Quick start

```bash
npm install
npm run dev        # http://localhost:5173 (also on your LAN for testing on an iPhone)
npm test           # unit tests (domain logic, store, backups)
npm run build      # typecheck + production build → dist/
npm run preview    # serve the production build on :4173
npm run e2e        # end-to-end flows at iPhone size (needs `npm run preview` running; uses local Edge/Chrome)
npm run e2e:webkit # same flows on WebKit (one-off: npx playwright-core install webkit)
```

`npm run deploy` builds the app and publishes it to the `gh-pages` branch, which GitHub Pages serves.
The build uses relative paths, so it works at any URL (for example `https://<user>.github.io/GymApp/`).

To try it on an iPhone, deploy `dist/` to any static HTTPS host (Netlify, Vercel, Cloudflare Pages,
GitHub Pages…), open it in Safari, then **Share → Add to Home Screen**. Service workers need HTTPS
(localhost is the only exception).

## Architecture

```
src/
  domain/      Pure TypeScript: types, PR detection, e1RM, stats, streaks, units, workout edit ops.
               No React, no storage — fully unit-tested.
  data/        Exercise library (143 exercises), home routines, split presets, sample-data generator.
  store/       Zustand stores. useData = persisted user data; useUI = ephemeral UI state;
               selectors = memoised derived data (PRs, today's plan, exercise lookup).
  lib/         Router (hash-based, iOS tab stacks), IndexedDB photo storage, audio/haptics, backups.
  ui/          Reusable components: Screen (collapsing large title), Sheet, dialogs, charts, controls, icons.
  features/    Screens: home, workouts, session (live logger), workout (shared set editor),
               progress, library (+ animated exercise figures), profile, exercises (picker),
               nutrition (onboarding, targets dashboard, food log).
```

Key decisions:

- **Minimal dependencies.** Runtime deps are React and Zustand, plus `barcode-detector` (MIT) for
  scanning, because iPhone Safari has no built-in barcode reader. It is imported only when the scanner
  opens, and its WebAssembly file (~950 KB) is served from this site, not a CDN. Charts, icons, router,
  animations and the service worker are hand-written for size and control.
- **Derived, not stored.** PRs, streaks and stats are computed from workout history, so editing or
  deleting a workout can never leave stale records behind.
- **Canonical units.** Weights are stored in kg and lengths in cm; conversion happens only in the UI.
- **One editor.** The live session and history editing share `WorkoutEditor` and the pure ops in
  `domain/workoutOps.ts`.
- **Resilient sessions.** The active workout and the rest timer (stored as an end timestamp) persist,
  so a reload or iOS killing the app never loses a workout.
- **Exercise demos** are SVG figures driven by joint-angle keyframes (`features/library/figure`).
  Every exercise has its own animation.
  - `patterns.ts` holds the keyframes:
    - The spine has two segments, so crunches curl instead of hinging.
    - Arms and thighs can point out of the picture plane (elbows flared, wide grips) and are foreshortened.
    - `lock` keeps planted hands, feet and toes fixed with two-bone IK, so nothing slides; knees and elbows always bend the anatomical way.
    - `track` moves the hands in a straight line, so presses go straight up.
    - `ecc` makes the lowering phase slower than the lift.
    - `smooth` gives cardio moves a continuous loop.
  - `scene.ts` does the timing and placement; `Figure.tsx` draws the figure. The figure has tapered limbs and highlights the target muscles on the exercise guide. Reduced motion shows the working position.
  - `audit.ts` (run by `audit.test.ts`) samples every animation through its whole loop and fails the build when any of these is wrong:
    - joints leave a human range of motion
    - a limb sinks into the floor
    - a planted hand or foot slides
    - a standing figure's centre of mass leaves its feet
    - a barbell's path drifts off mid-foot
  - `debug.html` (dev server only) shows a filmstrip of every animation with its audit result. Narrow it with `?only=deadlift,pushup`.

## Home workouts

The Library's **Home** section lists 114 exercises you can do without a gym, in four groups:
Bodyweight, Dumbbell, Resistance Band, and Cardio & HIIT (all no-equipment). A second row of
chips narrows any group to a body area (chest, back, shoulders, arms, legs, abs, full body).

- **Levels.** Every exercise and routine is Beginner, Intermediate or Advanced, and each group
  lists them in that order, so the easier and harder versions of a movement sit together
  (knee → incline → regular → decline → archer push-up).
- **Alternatives.** Each exercise links to swaps for when you lack the equipment or need it easier
  or harder. Every exercise that needs equipment offers at least one you can do without any
  (household items such as a chair, table, wall or towel count as no equipment).
- **No duplicates.** Gym exercises that need only home equipment (pull-up, plank, lateral raise,
  hammer curl…) are listed in Home too, rather than being copied.
- **Routines.** 15 ready-made home routines across the three levels, for no equipment, dumbbells
  or a band. Each saves as a normal routine.
- **Data.** Exercises are defined in `src/data/exercises.ts` and `exercises.home.ts`. Level, body
  area, alternatives and Home listing for every exercise live in `src/data/exerciseMeta.ts`.
  `exerciseMeta.test.ts` checks that every exercise has metadata, an animation and Arabic text,
  that alternatives point to real exercises, and that the library covers every area and level.

## Workout environments

Onboarding asks where you train (Gym, Home or Both), your home equipment and your experience.
They can be changed any time in Profile → **Workout Preferences**, and the whole app follows them.

- **Classification** (`src/data/gear.ts`): each exercise's equipment list maps to the gear it needs,
  giving every exercise `envs` (gym, home), `requires` and `optional`. Machines and cables exist
  only at a gym; household items (chair, table, wall, towel) never count. A short list of home
  versions (chair dip, towel curl, floor press…) is Home only. One entry per exercise, however many places it fits.
- **One rule set** (`src/domain/compat.ts`): `isCompatible`, `availableIn`, `suggestAlternatives`,
  `routineConflicts` and `discoverExercises`. The library (Gym and Home sections), search, the exercise
  picker, alternatives, programs, home routines and Home's Discover row all use it.
- **Programs** (`src/data/plans.ts`): Push/Pull/Legs, Upper/Lower and Full Body are written as movement
  slots with exercises best first, and built for the gym or for your home gear. Beginners get one set
  less and no advanced lifts when an easier option exists; the program for your level is marked Recommended.
- **Changing preferences** never edits data. Routines with exercises that no longer fit are flagged in
  Workouts and the routine editor, with suggested swaps you can tap; history, records and splits are untouched.
- `src/data/compat.test.ts` checks the classification and every filtering, swap and program rule.

## Fitness goals

Five goals: Gain Weight, Build Muscle, Improve Fitness, Maintain Weight and Lose Weight. You pick a
required **primary** goal and an optional **secondary** goal. Only goals that combine are offered:
never the same goal twice, and never two weight goals. The rules live in `src/domain/goals.ts`.
Goals can be changed any time in Profile → **Fitness Goals**.

The primary goal always counts for more:

- **Calories:** the primary weight goal sets the direction. If the primary goal is Build Muscle or
  Improve Fitness, a secondary weight goal sets it instead, at a gentler pace. Protein and fat blend
  70% primary and 30% secondary. Under-18s never get a calorie deficit, and any surplus is capped.
- **Training:** rep ranges follow the primary goal. Rest is blended. Maintain Weight trains with one
  set less. Improve Fitness and Lose Weight add a conditioning finisher to every workout as the
  primary goal, or to every other workout as the secondary goal. The recommended program depends on
  both experience level and goals.
- **Progress:** Home's **Your focus** card shows the measure that matters for each goal: body-weight
  trend, weekly sets, or workouts and conditioning work this week (`src/domain/focus.ts`).

Home equipment is an independent multi-select. **Bodyweight** combines with any equipment, and
selecting nothing means bodyweight only. Home plans mix the kinds of equipment you selected (for
example dumbbell, band and bodyweight exercises) and never use equipment you don't have.

## Workout names: home vs gym

Home and gym workouts use different names, decided in `src/domain/workoutNames.ts`.

- **Gym** programs keep the usual training terms: Push / Pull / Legs, Upper / Lower, Full Body,
  and a Body Part Split (Chest & Triceps, Back & Biceps, Legs, Shoulders & Arms).
- **Home** uses one simple category per workout, never a combination: **Chest, Back, Shoulders,
  Arms, Core, Legs, Glutes, Full Body, Cardio, Stretching & Mobility**, plus **Rest** for days off.
  There is one generated workout per category, built from the user's equipment and level
  (`homeCategoryRoutines` in `src/data/plans.ts`). Home programs are weeks made of these days:
  Full Body Plan (3 days), 4-Day Muscle Plan (Chest, Back, Legs, Shoulders) and 6-Day Muscle Plan
  (Chest, Back, Legs, Shoulders, Arms, Glutes).
- **Schedule editing:** at home, every day can be set to any category or Rest, both in onboarding
  and in the split editor. A category picked in the split editor becomes a routine on save.
- **Both:** the Splits tab shows a set of programs for each place, each in its own terms.

A workout's category comes from what it trains: its exercises' primary muscles, weighted by sets.
Tests in `src/domain/workoutNames.test.ts` check that every category workout really falls in its
own category for every equipment set, level and goal, that home never shows combined or gym names
(in English or Arabic), and that the same muscles never train two days running.

Exercises are shared by both places: there is still one record per exercise. Stretching & Mobility
is a body area in the library, with seven stretches (each with its own animation), a Full Body
Stretching routine, and a stretch suggestion on rest days.

## Nutrition

On first launch a short questionnaire sets personal daily calorie and macro targets (goal, gender,
age, height, weight, activity level, optional target weight) and picks a weekly training split that
starts today. Both are required before entering the app (`src/lib/onboarding.ts` decides which
questions are still needed). The Nutrition tab (also reachable from the Home card) shows the
targets, what has been eaten, what is left, and the day's food log.

- **Method** (`src/domain/nutrition.ts`): resting energy from the Mifflin-St Jeor equation, times a
  standard activity factor (1.2 / 1.375 / 1.55 / 1.725) for maintenance calories, then a goal
  adjustment: lose −20%, build muscle +10%, maintain 0, gain +15%.
- **Macros:** protein from body weight (1.6–2.0 g/kg by goal), fat as 25–30% of calories,
  carbohydrate from the remainder.
- **Safeguards:** a deficit never goes below 1,200 kcal (women) or 1,500 kcal (men), under-18s never
  get a deficit, and protein is capped for very high body weights.
- **Derived, not stored:** only the answers are saved. Targets are recalculated from them and the
  latest body-weight entry, so logging a new weight or editing the plan updates them immediately.

### Logging food

**Add Food** opens one sheet: a search box, a **Scan** button, results, and **Enter manually**.

- **Common foods** (`src/data/foods.ts`): 77 everyday foods (rice, bread, eggs, chicken, dates, laban,
  cola…) with Arabic names and USDA household servings. They are generated from **USDA FoodData Central**
  (SR Legacy, public domain) and work instantly and offline. Drinks are converted to per 100 ml with each
  drink's measured weight. Regenerate the file rather than editing numbers by hand.
- **Products and barcodes** come from **Open Food Facts** (`src/lib/foodApi.ts`): free, no API key
  (nothing secret ships with the app), ODbL licensed, credited where shown.
  - **Lookup pipeline:** your own products first (a barcode you entered by hand is recognised
    instantly), then memory, then the device cache (`src/lib/productStore.ts`, IndexedDB), then one
    network request. A cached product older than a week is shown at once and refreshed in the
    background. Identical lookups in flight share one request; timeouts and dropped connections are
    retried with exponential backoff and jitter. "Not found" is remembered for a day (Retry skips it).
    Previously scanned products work offline.
  - **Rate limits:** Open Food Facts allows 15 product reads and 10 searches a minute per IP address
    and may ban IPs that go over. The client keeps itself under both (cached answers don't count) and
    never retries a "busy" reply.
  - **Search** uses Open Food Facts' search service (`search.openfoodfacts.org`, English and Arabic).
    The old `/cgi/search.pl` endpoint now refuses anonymous requests.
  - **Data model** (`src/domain/food.ts`): values are stored per 100 g/ml with the label's original
    basis, source, last update, allergens and ingredients. Saturated fat, sugars, fibre and sodium are
    kept when listed and stay unknown (never 0) when not. `validateNutrition` flags calories that
    disagree with the macros and impossible macro totals. A kJ figure typed into the kcal field is
    converted only when the macros confirm it. Open Food Facts data is labelled as community data,
    never as verified; the bundled USDA foods are reference data.
- **Codes** (`src/domain/food.ts`, `parseScannedCode`):
  - Accepted: EAN-13, EAN-8, UPC-A and UPC-E (expanded), checked with their check digit so a misread is
    rejected. A UPC's 12- and 13-digit forms are one product.
  - QR codes are accepted when they identify a product: GS1 Digital Link (`https://…/01/<GTIN>`) or
    GS1 element strings. Products are keyed by barcode, so QR alone could not cover them.
- **Never 0 kcal by accident:** a product with no usable nutrition (energy missing, impossible, or 0
  with no macros) can't be logged as-is. It opens the manual form pre-filled, asking for the label
  values. Individual missing macros are shown as unknown ("–"), in the diary too.
- **Camera** (`src/lib/scanner.ts`): the browser's own barcode detector where it has one (Android
  Chrome), otherwise zxing-wasm served from this site. A code with a valid check digit is accepted on
  the first read, with a short vibration; scanning stops after a read. Continuous focus and a
  flashlight button where the camera supports them. Needs https; typing the number always works.
- **After adding a scanned product** the scanner reopens for the next item. Favourites (heart), one-tap
  "log again" on recent foods, and the amount used last time are remembered.
- **Not found:** enter it from the label (saved with the barcode, so it scans instantly next time),
  search by name or brand, or add it to Open Food Facts.
- **Measure, don't assume:** `node scripts/food-perf.mjs` (with the dev server running) times
  lookups (network, memory, device, offline), duplicate requests, search and barcode decoding against
  real Saudi-market barcodes from the SFDA product register.

## Languages

English and Arabic (`src/i18n`). `en.ts` defines every key; `ar.ts` must cover all of them,
and the tests enforce this, Arabic plural forms included. Exercise content lives in
`src/data/exercises.ar.ts` and `src/data/exercises.home.ar.ts`. Arabic switches the layout to right-to-left (`src/styles/rtl.css`).

Arabic text uses the beIN Normal font (`src/assets/fonts/beIN-Normal.ttf`). It is loaded only for
Arabic characters. That font has no diacritic positioning, so Arabic UI text is shown without
tashkeel (`plainArabic` in `src/i18n`). The font belongs to beIN Media Group, so make sure your use
is licensed.

## Storage and adding a backend

- User data persists to `localStorage` via `store/storage.ts` (schema-versioned, with a `migrate` hook).
- Progress photos are compressed to JPEG and stored in IndexedDB (`lib/photoDb.ts`) as raw bytes,
  because some WebKit builds reject Blob values in IndexedDB.
- Every entity has a string UUID, so records can sync without remapping.

To add an account and sync, replace `safeStorage` in `store/storage.ts` with an adapter that writes
through to your API (or move the store actions to call an API layer), and add auth around `App`.
The JSON export format in `lib/backup.ts` is a ready-made sync and migration payload.

## Data safety

Profile → **Export backup** downloads all data as JSON. Photos are not included in backups.
Installing to the home screen also exempts the app from Safari's 7-day storage eviction.
