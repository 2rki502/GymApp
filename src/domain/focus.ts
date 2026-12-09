/**
 * Goal-based progress: the one number that tells each goal whether it is moving.
 * Weight goals follow the body-weight trend, Build Muscle follows training volume,
 * Improve Fitness follows how often the user trains and does conditioning work.
 */
import { addDays, startOfWeek, toLocalDate } from './dates';
import { comparePeriod, inRange } from './stats';
import type { BodyWeightEntry, FitnessGoal, ID, Workout } from './types';

export type FocusStatus = 'good' | 'neutral' | 'off' | 'empty';

export type FocusStat =
  | { kind: 'weight'; goal: FitnessGoal; changeKg: number | null; status: FocusStatus }
  | { kind: 'volume'; goal: FitnessGoal; sets: number; previous: number; status: FocusStatus }
  | { kind: 'fitness'; goal: FitnessGoal; workouts: number; target: number; conditioning: number; status: FocusStatus };

/** Weight change over the last four weeks, from the weigh-ins closest to each end. */
export function weightChange(weights: BodyWeightEntry[], now = new Date(), days = 28): number | null {
  if (weights.length < 2) return null;
  const sorted = [...weights].sort((a, b) => a.date.localeCompare(b.date));
  const since = toLocalDate(addDays(now, -days));
  const window = sorted.filter((w) => w.date >= since);
  // Need a weigh-in near the start of the window: the last one before it, or the first inside it.
  const before = sorted.filter((w) => w.date < since).pop();
  const first = before ?? window[0];
  const last = sorted[sorted.length - 1];
  if (!first || first === last) return null;
  return Math.round((last.weight - first.weight) * 10) / 10;
}

/** Is a weight change heading the way the goal wants? Within ±0.5 kg counts as steady. */
function weightStatus(goal: FitnessGoal, change: number | null): FocusStatus {
  if (change === null) return 'empty';
  const steady = Math.abs(change) <= 0.5;
  if (goal === 'maintain') return Math.abs(change) <= 1 ? 'good' : 'off';
  if (steady) return 'neutral';
  return (goal === 'lose') === change < 0 ? 'good' : 'off';
}

/** The progress number for one goal. `isConditioning` says which exercises count as cardio. */
export function focusStat(
  goal: FitnessGoal,
  data: { workouts: Workout[]; weights: BodyWeightEntry[]; weeklyGoal: number },
  isConditioning: (id: ID) => boolean,
  now = new Date(),
): FocusStat {
  if (goal === 'gain' || goal === 'lose' || goal === 'maintain') {
    const changeKg = weightChange(data.weights, now);
    return { kind: 'weight', goal, changeKg, status: weightStatus(goal, changeKg) };
  }
  if (goal === 'muscle') {
    const { current, previous } = comparePeriod(data.workouts, 'week', now);
    const status: FocusStatus = current.sets === 0 && previous.sets === 0 ? 'empty' : current.sets >= previous.sets ? 'good' : 'neutral';
    return { kind: 'volume', goal, sets: current.sets, previous: previous.sets, status };
  }
  const week = inRange(data.workouts, startOfWeek(now), addDays(now, 1));
  const conditioning = week.reduce((n, w) => n + w.exercises.filter((e) => isConditioning(e.exerciseId) && e.sets.some((s) => s.done)).length, 0);
  const target = Math.max(1, data.weeklyGoal);
  return {
    kind: 'fitness',
    goal,
    workouts: week.length,
    target,
    conditioning,
    status: week.length === 0 ? 'empty' : week.length >= target ? 'good' : 'neutral',
  };
}
