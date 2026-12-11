import { describe, expect, it } from 'vitest';
import { EXERCISES } from '@/data/exercises';
import { programsFor, recommendedProgramId } from '@/data/plans';
import { focusStat, weightChange } from './focus';
import {
  bestProgram, calorieAdjust, compatibleSecondaries, fitSecondary, focusReps, GOALS, goalsCompatible, trainingFocus, type Goals,
} from './goals';
import { calcTargets, type TargetInput } from './nutrition';
import type { BodyWeightEntry, FitnessGoal, HomeGear, Workout } from './types';

const byId = new Map(EXERCISES.map((e) => [e.id, e]));
const g = (primary: FitnessGoal, secondary: FitnessGoal | null = null): Goals => ({ primary, secondary });

describe('goal choices', () => {
  it('offers the five goals in order', () => {
    expect(GOALS).toEqual(['gain', 'muscle', 'fitness', 'maintain', 'lose']);
  });

  it('hides conflicting weight goals and the primary goal itself', () => {
    expect(compatibleSecondaries('gain')).toEqual(['muscle', 'fitness']);
    expect(compatibleSecondaries('maintain')).toEqual(['muscle', 'fitness']);
    expect(compatibleSecondaries('lose')).toEqual(['muscle', 'fitness']);
    expect(compatibleSecondaries('muscle')).toEqual(['gain', 'fitness', 'maintain', 'lose']);
    expect(compatibleSecondaries('fitness')).toEqual(['gain', 'muscle', 'maintain', 'lose']);
    for (const p of GOALS) expect(compatibleSecondaries(p)).not.toContain(p);
  });

  it('accepts the example pairs and a single goal', () => {
    expect(goalsCompatible('gain', 'muscle')).toBe(true);
    expect(goalsCompatible('maintain', 'muscle')).toBe(true);
    expect(goalsCompatible('muscle', 'fitness')).toBe(true);
    expect(goalsCompatible('maintain', 'fitness')).toBe(true);
    expect(goalsCompatible('fitness', null)).toBe(true);
  });

  it('rejects duplicates and contradictions', () => {
    expect(goalsCompatible('muscle', 'muscle')).toBe(false);
    expect(goalsCompatible('gain', 'lose')).toBe(false);
    expect(goalsCompatible('gain', 'maintain')).toBe(false);
    expect(goalsCompatible('lose', 'gain')).toBe(false);
    // Changing the primary goal drops a secondary goal that no longer fits.
    expect(fitSecondary('lose', 'gain')).toBeNull();
    expect(fitSecondary('lose', 'lose')).toBeNull();
    expect(fitSecondary('lose', 'muscle')).toBe('muscle');
  });
});

describe('calories from two goals', () => {
  const base: TargetInput = { goal: 'maintain', sex: 'male', age: 30, heightCm: 180, weightKg: 80, activity: 'moderate' };

  it('lets the primary weight goal set the direction', () => {
    expect(calorieAdjust(g('gain', 'muscle'))).toBe(0.15);
    expect(calorieAdjust(g('lose', 'muscle'))).toBe(-0.2);
    expect(calorieAdjust(g('maintain', 'fitness'))).toBe(0);
  });

  it('follows a secondary weight goal at a gentler pace', () => {
    expect(calorieAdjust(g('muscle', 'lose'))).toBe(-0.1);
    expect(calorieAdjust(g('muscle', 'maintain'))).toBe(0);
    expect(calorieAdjust(g('fitness', 'gain'))).toBe(0.1);
    expect(calorieAdjust(g('muscle'))).toBe(0.1);
    expect(calorieAdjust(g('fitness'))).toBe(0);
  });

  it('never gives under-18s a deficit or a large surplus', () => {
    for (const pair of [g('lose'), g('muscle', 'lose'), g('fitness', 'lose'), g('lose', 'fitness')]) expect(calorieAdjust(pair, 16)).toBe(0);
    expect(calorieAdjust(g('gain', 'muscle'), 16)).toBe(0.1);
    expect(calcTargets({ ...base, goal: 'muscle', secondary: 'lose', age: 16 }).calories).toBe(calcTargets({ ...base, age: 16 }).calories);
  });

  it('weighs the primary goal more than the secondary for macros', () => {
    const maintain = calcTargets(base);
    const withMuscle = calcTargets({ ...base, secondary: 'muscle' });
    const muscleFirst = calcTargets({ ...base, goal: 'muscle', secondary: 'maintain' });
    expect(withMuscle.calories).toBe(maintain.calories);
    expect(withMuscle.protein).toBeGreaterThan(maintain.protein);
    expect(muscleFirst.protein).toBeGreaterThan(withMuscle.protein);
  });

  it('ignores a secondary goal that conflicts with the primary', () => {
    expect(calcTargets({ ...base, goal: 'gain', secondary: 'lose' })).toEqual(calcTargets({ ...base, goal: 'gain' }));
  });
});

describe('training from goals', () => {
  it('moves rep ranges up for fitness and fat loss, never for muscle', () => {
    expect(focusReps('5-8', trainingFocus(g('fitness')))).toBe('8-10');
    expect(focusReps('8-10 / leg', trainingFocus(g('lose')))).toBe('10-12 / leg');
    expect(focusReps('45s', trainingFocus(g('lose')))).toBe('45s');
    expect(focusReps('5-8', trainingFocus(g('muscle', 'fitness')))).toBe('5-8');
  });

  it('keeps reps at 6 or more for under-18s', () => {
    expect(focusReps('3-5', trainingFocus(g('muscle'), 15))).toBe('6-10');
    expect(focusReps('3-5', trainingFocus(g('muscle'), 30))).toBe('3-5');
  });

  it('adds conditioning: every workout for a primary goal, every other for a secondary', () => {
    expect(trainingFocus(g('fitness')).cardio).toBe('every');
    expect(trainingFocus(g('muscle', 'fitness')).cardio).toBe('alternate');
    expect(trainingFocus(g('muscle', 'gain')).cardio).toBe('none');
  });

  it('gives the primary goal more say over rest than the secondary', () => {
    const a = trainingFocus(g('muscle', 'fitness')).restFactor;
    const b = trainingFocus(g('fitness', 'muscle')).restFactor;
    expect(a).toBeGreaterThan(b);
  });

  const exercisesOf = (goals: Goals | null, env: 'gym' | 'home' = 'gym', gear: HomeGear[] = []) =>
    programsFor({ env, gear, level: 'Intermediate', goals }).find((p) => p.id.startsWith('ul'))!.routines;

  it('puts conditioning finishers into the plan for fitness goals only', () => {
    const cardio = (id: string) => [...byId.get(id)!.primary, ...byId.get(id)!.secondary].includes('cardio') || id === 'kettlebell-swing';
    const count = (rs: ReturnType<typeof exercisesOf>) => rs.filter((r) => r.exercises.some((e) => cardio(e.exerciseId))).length;
    expect(count(exercisesOf(g('muscle')))).toBe(0);
    expect(count(exercisesOf(g('fitness')))).toBe(2);
    expect(count(exercisesOf(g('muscle', 'fitness')))).toBe(1);
    // Finishers at home are bodyweight when there is no equipment; the home plan has four workouts.
    const home = exercisesOf(g('lose'), 'home', []);
    expect(home).toHaveLength(4);
    expect(count(home)).toBe(4);
  });

  it('trains with less volume to maintain', () => {
    const sets = (goals: Goals) => exercisesOf(goals).flatMap((r) => r.exercises).reduce((n, e) => n + e.sets, 0);
    expect(sets(g('maintain'))).toBeLessThan(sets(g('muscle')));
  });

  it('recommends programs by level and goal', () => {
    expect(bestProgram('Beginner', g('muscle'))).toBe('fb');
    expect(bestProgram('Advanced', g('muscle'))).toBe('ppl');
    expect(bestProgram('Advanced', g('maintain'))).toBe('ul');
    expect(recommendedProgramId('Advanced', g('fitness', 'muscle'))).toBe('ul');
    expect(recommendedProgramId(null)).toBe('ul');
  });
});

describe('mixing bodyweight with equipment at home', () => {
  const styles = (gear: HomeGear[]) => {
    const all = programsFor({ env: 'home', gear, level: 'Intermediate', goals: g('muscle') })
      .flatMap((p) => p.routines.flatMap((r) => r.exercises))
      .map((e) => byId.get(e.exerciseId)!);
    return new Set(all.map((e) => (e.homeGroup === 'noequipment' ? 'bodyweight' : e.homeGroup)));
  };

  it('uses bodyweight, dumbbell and band exercises together', () => {
    expect([...styles(['none', 'dumbbells', 'bands'])].sort()).toEqual(['band', 'bodyweight', 'dumbbell']);
  });

  it('never uses equipment the user does not have', () => {
    expect(styles(['none', 'bands']).has('dumbbell')).toBe(false);
    expect([...styles([])]).toEqual(['bodyweight']);
  });

  it('builds the same gym plans whatever is owned at home', () => {
    const gym = (gear: HomeGear[]) => programsFor({ env: 'gym', gear, level: 'Intermediate' }).map((p) => p.routines);
    expect(gym(['none', 'dumbbells', 'bands'])).toEqual(gym([]));
  });

  it('keeps one record per exercise', () => {
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
  });
});

describe('goal progress', () => {
  const now = new Date(2026, 5, 17, 12); // Wednesday
  const w = (date: string, weight: number): BodyWeightEntry => ({ id: date, date, weight });
  const workout = (day: number, ids: string[], sets = 3): Workout => ({
    id: `w${day}${ids.join()}`,
    name: 'W',
    startedAt: new Date(2026, 5, day, 9).toISOString(),
    endedAt: new Date(2026, 5, day, 10).toISOString(),
    exercises: ids.map((exerciseId, i) => ({
      id: `${i}`,
      exerciseId,
      restSec: 60,
      sets: Array.from({ length: sets }, (_, k) => ({ id: `${k}`, type: 'normal' as const, done: true, weight: 20, reps: 10, duration: null })),
    })),
  });
  const cardio = (id: string) => byId.get(id)?.primary.includes('cardio') ?? false;

  it('follows the weight trend over four weeks', () => {
    const weights = [w('2026-05-10', 82), w('2026-05-25', 81), w('2026-06-16', 80)];
    expect(weightChange(weights, now)).toBe(-2);
    expect(focusStat('lose', { workouts: [], weights, weeklyGoal: 3 }, cardio, now).status).toBe('good');
    expect(focusStat('gain', { workouts: [], weights, weeklyGoal: 3 }, cardio, now).status).toBe('off');
    expect(focusStat('maintain', { workouts: [], weights: [w('2026-06-01', 80), w('2026-06-16', 80.4)], weeklyGoal: 3 }, cardio, now).status).toBe('good');
    expect(focusStat('lose', { workouts: [], weights: [w('2026-06-16', 80)], weeklyGoal: 3 }, cardio, now).status).toBe('empty');
  });

  it('follows weekly sets for Build Muscle', () => {
    const st = focusStat('muscle', { workouts: [workout(15, ['bench-press', 'db-curl']), workout(9, ['bench-press'])], weights: [], weeklyGoal: 3 }, cardio, now);
    expect(st).toMatchObject({ kind: 'volume', sets: 6, previous: 3, status: 'good' });
  });

  it('follows workouts and conditioning for Improve Fitness', () => {
    const st = focusStat('fitness', { workouts: [workout(15, ['squat', 'burpee']), workout(16, ['push-up'])], weights: [], weeklyGoal: 3 }, cardio, now);
    expect(st).toMatchObject({ kind: 'fitness', workouts: 2, target: 3, conditioning: 1, status: 'neutral' });
  });
});
