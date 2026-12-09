/**
 * Exercise compatibility: the single place that decides which exercises fit where the
 * user trains and what they own. Every screen (library, search, picker, alternatives,
 * programs, routine checks, suggestions) goes through these functions, so they always agree.
 */
import { goalAffinity, type Goals } from './goals';
import type { Env, Exercise, Gear, HomeGear, ID, Level, Routine, RoutineExercise, Settings, WorkoutPlace } from './types';

export interface TrainingPrefs {
  place: WorkoutPlace;
  gear: HomeGear[];
  level: Level | null;
  /** Primary and secondary fitness goals, when set. */
  goals?: Goals | null;
  /** Age in years, when known (minors get gentler plans). */
  age?: number | null;
}

export const PLACES: WorkoutPlace[] = ['gym', 'home', 'both'];
export const HOME_GEAR: HomeGear[] = ['none', 'dumbbells', 'bands', 'pullupBar', 'kettlebells', 'bench', 'barbell', 'plates', 'mat', 'other'];
export const LEVELS: Level[] = ['Beginner', 'Intermediate', 'Advanced'];

/** "Other equipment" covers the small items people keep at home besides the listed ones. */
const OTHER_GEAR: Gear[] = ['abWheel', 'dipBars'];

/** The user's preferences, or null while they haven't been chosen (everything is shown). */
export function prefsOf(
  s: Pick<Settings, 'workoutPlace' | 'homeGear' | 'experience'>,
  extra: { goals?: Goals | null; age?: number | null } = {},
): TrainingPrefs | null {
  return s.workoutPlace ? { place: s.workoutPlace, gear: s.homeGear, level: s.experience, goals: extra.goals ?? null, age: extra.age ?? null } : null;
}

/**
 * Tap an equipment option. Every option is independent: bodyweight combines with any
 * equipment, and selecting one never clears another.
 */
export function toggleGear(gear: HomeGear[], g: HomeGear): HomeGear[] {
  if (gear.includes(g)) return gear.filter((x) => x !== g);
  return [...gear, g].sort((a, b) => HOME_GEAR.indexOf(a) - HOME_GEAR.indexOf(b));
}

/** True when the user has no equipment, or asked for bodyweight training alongside it. */
export const wantsBodyweight = (gear: HomeGear[]) => gear.includes('none') || [...ownedGear(gear)].every((g) => g === 'mat');

/** Older saves offered "Barbell and weights" as one option: keep their plates when upgrading. */
export function upgradeGear(gear: HomeGear[]): HomeGear[] {
  return gear.includes('barbell') && !gear.includes('plates') ? toggleGear(gear, 'plates') : gear;
}

/** Where the user trains, as environments. */
export const envsOf = (place: WorkoutPlace): Env[] => (place === 'both' ? ['gym', 'home'] : [place]);

/** Gear available at home from the user's answers. */
export function ownedGear(gear: HomeGear[]): Set<Gear> {
  const out = new Set<Gear>();
  for (const g of gear) {
    if (g === 'none') continue;
    if (g === 'other') OTHER_GEAR.forEach((x) => out.add(x));
    else out.add(g);
  }
  return out;
}

/** Requirement groups the user's home gear can't meet (empty = can do it at home). */
export function missingAtHome(ex: Exercise, gear: HomeGear[]): Gear[][] {
  const owned = ownedGear(gear);
  return (ex.requires ?? []).filter((group) => !group.some((g) => owned.has(g)));
}

/** Can this exercise be done in this environment with this home gear? */
export function availableIn(ex: Exercise, env: Env, gear: HomeGear[]): boolean {
  if (ex.custom || !ex.envs) return true;
  if (!ex.envs.includes(env)) return false;
  return env === 'gym' || missingAtHome(ex, gear).length === 0;
}

/** Does this exercise fit the user's preferences? No preferences yet = everything fits. */
export function isCompatible(ex: Exercise, prefs: TrainingPrefs | null): boolean {
  if (!prefs) return true;
  return envsOf(prefs.place).some((env) => availableIn(ex, env, prefs.gear));
}

export type EnvClass = 'gym' | 'home' | 'both';

/** Gym Only, Home Only, or Gym & Home: where the exercise can be done at all. */
export function envClass(ex: Exercise): EnvClass {
  const envs = ex.envs ?? ['gym', 'home'];
  return envs.length === 2 ? 'both' : envs[0];
}

const levelRank = (l: Level | null | undefined) => (l ? LEVELS.indexOf(l) : 1);

/**
 * Exercises more than one level above the user are held back from recommendations
 * (a beginner isn't offered advanced lifts). They stay in the library for browsing.
 */
export const suitsLevel = (ex: Exercise, level: Level | null) => !ex.level || !level || levelRank(ex.level) - levelRank(level) <= 1;

/**
 * Swaps for an exercise that fit the user: every curated alternative that fits, then
 * (up to `n` in total) the closest matches by muscles, body area, logging kind and difficulty.
 */
export function suggestAlternatives(ex: Exercise, all: Exercise[], prefs: TrainingPrefs | null, n = 3, exclude: ReadonlySet<ID> = new Set()): Exercise[] {
  const byId = new Map(all.map((e) => [e.id, e]));
  const ok = (e: Exercise | undefined): e is Exercise => !!e && e.id !== ex.id && !e.custom && !exclude.has(e.id) && isCompatible(e, prefs);
  const out: Exercise[] = [];
  for (const id of ex.alternatives ?? []) {
    const e = byId.get(id);
    if (ok(e) && suitsLevel(e, prefs?.level ?? null) && !out.includes(e)) out.push(e);
  }
  if (out.length < n) {
    const scored = all
      .filter((e) => ok(e) && !out.includes(e) && suitsLevel(e, prefs?.level ?? null))
      .map((e) => ({ e, score: similarity(ex, e, prefs?.level ?? ex.level ?? null) }))
      .filter((x) => x.score > 2)
      .sort((a, b) => b.score - a.score);
    for (const { e } of scored) {
      if (out.length >= n) break;
      out.push(e);
    }
  }
  return out;
}

/** How good a stand-in `b` is for `a`: shared main muscles matter most. */
function similarity(a: Exercise, b: Exercise, level: Level | null): number {
  const primary = b.primary.filter((m) => a.primary.includes(m)).length;
  const secondary = b.secondary.filter((m) => a.primary.includes(m) || a.secondary.includes(m)).length;
  let score = primary * 3 + secondary;
  if (primary === 0) return 0;
  if (a.area && a.area === b.area) score += 2;
  if (a.kind === b.kind) score += 1;
  score -= Math.abs(levelRank(b.level) - levelRank(level)) * 0.5;
  return score;
}

// ─── Routines that no longer fit ─────────────────────────────────────────────

export interface RoutineConflict {
  routine: Routine;
  items: { item: RoutineExercise; exercise: Exercise; swaps: Exercise[] }[];
}

/** Exercises in saved routines the user can't do with their current preferences. */
export function routineConflicts(routines: Routine[], lookup: (id: ID) => Exercise, all: Exercise[], prefs: TrainingPrefs | null): RoutineConflict[] {
  if (!prefs) return [];
  const out: RoutineConflict[] = [];
  for (const routine of routines) {
    const inRoutine = new Set(routine.exercises.map((e) => e.exerciseId));
    const items = routine.exercises
      .map((item) => ({ item, exercise: lookup(item.exerciseId) }))
      .filter(({ exercise }) => exercise.id !== 'unknown' && !isCompatible(exercise, prefs))
      .map(({ item, exercise }) => ({ item, exercise, swaps: suggestAlternatives(exercise, all, prefs, 3, inRoutine) }));
    if (items.length) out.push({ routine, items });
  }
  return out;
}

/**
 * Replace one exercise in a routine, keeping its place, sets and rest. Reps come from the
 * new exercise when one is timed and the other isn't (a plank can't use "8-12"), and a
 * target load never carries over to a different exercise.
 */
export function swapInRoutine(r: Routine, itemId: ID, to: Exercise, from: Exercise): Routine {
  const timedChange = (to.kind === 'time') !== (from.kind === 'time');
  return {
    ...r,
    exercises: r.exercises.map((e) => {
      if (e.id !== itemId) return e;
      const { weight: _weight, ...rest } = e;
      return { ...rest, exerciseId: to.id, reps: timedChange ? to.recommended.reps : e.reps };
    }),
  };
}

// ─── Discovery ───────────────────────────────────────────────────────────────

/**
 * A short, varied pick of exercises to try: they fit the user's place, equipment and level,
 * weren't done recently, and cover different body areas. `seed` (e.g. the day number)
 * changes the pick from day to day while keeping it stable within a day.
 */
export function discoverExercises(all: Exercise[], prefs: TrainingPrefs | null, recent: ReadonlySet<ID>, seed: number, n = 6): Exercise[] {
  const pool = all.filter((e) => !e.custom && !recent.has(e.id) && isCompatible(e, prefs) && suitsLevel(e, prefs?.level ?? null));
  const goals = prefs?.goals ?? null;
  // Deterministic shuffle (mulberry32) so the order varies by seed.
  let a = seed >>> 0;
  const rand = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let x = Math.imul(a ^ (a >>> 15), 1 | a);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
  // Exercises that serve the user's goals rise towards the front (the primary goal counts double).
  const shuffled = pool.map((e) => ({ e, r: rand() - 0.35 * goalAffinity(e, goals) })).sort((p, q) => p.r - q.r).map((x) => x.e);
  // One per body area first, then fill.
  const out: Exercise[] = [];
  const areas = new Set<string>();
  for (const e of shuffled) {
    if (out.length >= n) break;
    if (!areas.has(e.area ?? '')) {
      areas.add(e.area ?? '');
      out.push(e);
    }
  }
  for (const e of shuffled) {
    if (out.length >= n) break;
    if (!out.includes(e)) out.push(e);
  }
  return out;
}
