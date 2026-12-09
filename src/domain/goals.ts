/**
 * Fitness goals: one required primary goal and an optional secondary goal that complements it.
 * This module is the single place that decides which goals combine, and how a pair of goals
 * shapes calories, training (reps, sets, rest, cardio), program choice and suggestions.
 * The primary goal always carries more weight than the secondary one.
 */
import type { FitnessGoal, Level } from './types';

export interface Goals {
  primary: FitnessGoal;
  secondary: FitnessGoal | null;
}

/** In the order they are offered. */
export const GOALS: FitnessGoal[] = ['gain', 'muscle', 'fitness', 'maintain', 'lose'];

/** Goals about body weight: only one of them can apply at a time. */
export const WEIGHT_GOALS: ReadonlySet<FitnessGoal> = new Set<FitnessGoal>(['gain', 'maintain', 'lose']);

export const isWeightGoal = (g: FitnessGoal) => WEIGHT_GOALS.has(g);

/**
 * Secondary goals that make sense next to `primary`: never the same goal, and never a
 * second weight goal (gaining and losing, or gaining and maintaining, contradict each other).
 */
export function compatibleSecondaries(primary: FitnessGoal): FitnessGoal[] {
  return GOALS.filter((g) => g !== primary && !(isWeightGoal(primary) && isWeightGoal(g)));
}

export const goalsCompatible = (primary: FitnessGoal, secondary: FitnessGoal | null) =>
  secondary === null || compatibleSecondaries(primary).includes(secondary);

/** Keep the secondary goal only while it still fits the primary one. */
export const fitSecondary = (primary: FitnessGoal, secondary: FitnessGoal | null | undefined): FitnessGoal | null =>
  secondary && goalsCompatible(primary, secondary) ? secondary : null;

export const isMinor = (age: number | null | undefined) => age != null && age < 18;

// ─── Nutrition ───────────────────────────────────────────────────────────────

/** Calorie change relative to maintenance when the goal is the primary one. */
export const GOAL_ADJUST: Record<FitnessGoal, number> = { gain: 0.15, muscle: 0.1, fitness: 0, maintain: 0, lose: -0.2 };

/**
 * A weight goal chosen as the secondary goal still sets the calorie direction (you can't build
 * muscle "and lose weight" on a surplus), but at a gentler pace than as a primary goal.
 */
const SECONDARY_WEIGHT_ADJUST: Record<'gain' | 'maintain' | 'lose', number> = { gain: 0.1, maintain: 0, lose: -0.1 };

/** Protein in grams per kg of body weight. */
export const PROTEIN_PER_KG: Record<FitnessGoal, number> = { gain: 1.8, muscle: 2.0, fitness: 1.6, maintain: 1.6, lose: 2.0 };

/** Share of calories from fat. Endurance work runs on carbohydrate, so fitness keeps fat lower. */
export const FAT_SHARE: Record<FitnessGoal, number> = { gain: 0.3, muscle: 0.25, fitness: 0.25, maintain: 0.3, lose: 0.25 };

/** Weight given to the secondary goal where two goals are blended. */
const SECONDARY_WEIGHT = 0.3;

const blend = (table: Record<FitnessGoal, number>, g: Goals) =>
  g.secondary ? table[g.primary] * (1 - SECONDARY_WEIGHT) + table[g.secondary] * SECONDARY_WEIGHT : table[g.primary];

/**
 * Calorie change for a pair of goals. Under-18s are still growing: they never get a deficit,
 * and a surplus stays modest.
 */
export function calorieAdjust(g: Goals, age: number | null = null): number {
  let adjust = GOAL_ADJUST[g.primary];
  if (!isWeightGoal(g.primary) && g.secondary && isWeightGoal(g.secondary)) {
    adjust = SECONDARY_WEIGHT_ADJUST[g.secondary as 'gain' | 'maintain' | 'lose'];
  }
  if (isMinor(age)) adjust = Math.min(Math.max(adjust, 0), 0.1);
  return adjust;
}

export const proteinPerKg = (g: Goals) => blend(PROTEIN_PER_KG, g);
export const fatShare = (g: Goals) => blend(FAT_SHARE, g);

// ─── Training ────────────────────────────────────────────────────────────────

export interface TrainingFocus {
  /** +1 moves rep ranges up (lighter, more reps), 0 keeps the program's ranges. */
  repShift: 0 | 1;
  /** Multiplier for rest between sets. */
  restFactor: number;
  /** Sets added to (or taken from) every exercise. */
  setsDelta: number;
  /** Conditioning finishers: on every workout, every other workout, or none. */
  cardio: 'every' | 'alternate' | 'none';
  /** No very low rep ranges (minors). */
  minReps: number;
}

const REST: Record<FitnessGoal, number> = { gain: 1.1, muscle: 1, fitness: 0.6, maintain: 0.9, lose: 0.75 };
const CARDIO_GOALS: ReadonlySet<FitnessGoal> = new Set<FitnessGoal>(['fitness', 'lose']);

/** How the goals shape a training plan. No goals = the programs as written. */
export function trainingFocus(g: Goals | null | undefined, age: number | null = null): TrainingFocus {
  const minReps = isMinor(age) ? 6 : 1;
  if (!g) return { repShift: 0, restFactor: 1, setsDelta: 0, cardio: 'none', minReps };
  const rest = blend(REST, g);
  return {
    // Rep ranges follow the primary goal only.
    repShift: CARDIO_GOALS.has(g.primary) ? 1 : 0,
    restFactor: Math.round(rest * 100) / 100,
    // Maintaining needs less volume; everything else keeps the program's sets.
    setsDelta: g.primary === 'maintain' ? -1 : 0,
    cardio: CARDIO_GOALS.has(g.primary) ? 'every' : g.secondary && CARDIO_GOALS.has(g.secondary) ? 'alternate' : 'none',
    minReps,
  };
}

/** Next rep range up: heavier strength ranges become muscle/endurance ranges. */
const REP_UP: Record<string, string> = {
  '3-5': '6-8',
  '5-8': '8-10',
  '6-8': '8-12',
  '6-10': '10-12',
  '8-10': '10-12',
  '8-12': '12-15',
  '10-12': '12-15',
  '10-15': '15-20',
  '12-15': '15-20',
};

/** Apply a focus to a rep target such as "5-8" or "8-10 / leg". Timed targets ("45s") stay. */
export function focusReps(reps: string, f: TrainingFocus): string {
  const m = /^(\d+)-(\d+)(.*)$/.exec(reps);
  if (!m) return reps;
  let range = `${m[1]}-${m[2]}`;
  if (f.repShift) range = REP_UP[range] ?? range;
  const [lo, hi] = range.split('-').map(Number);
  if (lo < f.minReps) range = `${f.minReps}-${Math.max(hi, f.minReps + 4)}`;
  return range + m[3];
}

/** Rest after a focus is applied, in 15 s steps, never under 30 s. */
export const focusRest = (sec: number, f: TrainingFocus) => Math.max(30, Math.round((sec * f.restFactor) / 15) * 15);

/** The program to suggest first for this experience level and these goals. */
export function bestProgram(level: Level | null, g: Goals | null | undefined): 'ppl' | 'ul' | 'fb' {
  const byLevel = level === 'Beginner' ? 'fb' : level === 'Advanced' ? 'ppl' : 'ul';
  if (!g) return byLevel;
  // Maintaining (or general fitness) doesn't need six days in the gym.
  if ((g.primary === 'maintain' || g.primary === 'fitness') && byLevel === 'ppl') return 'ul';
  return byLevel;
}

/** How strongly an exercise matches the goals, for ordering suggestions (0 = neutral). */
export function goalAffinity(ex: { primary: string[]; secondary: string[]; kind: string }, g: Goals | null | undefined): number {
  if (!g) return 0;
  const cardio = ex.primary.includes('cardio') || ex.secondary.includes('cardio');
  const strength = ex.kind === 'weight';
  const score = (goal: FitnessGoal) => (CARDIO_GOALS.has(goal) ? (cardio ? 1 : 0) : goal === 'muscle' || goal === 'gain' ? (strength ? 1 : 0) : 0);
  return score(g.primary) + (g.secondary ? score(g.secondary) * 0.5 : 0);
}
