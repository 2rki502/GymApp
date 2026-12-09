import { useMemo } from 'react';
import { EXERCISES } from '@/data/exercises';
import { localizeExercise } from '@/data/localize';
import { toLocalDate, weekdayIndex } from '@/domain/dates';
import { isCompatible, prefsOf, routineConflicts, type TrainingPrefs } from '@/domain/compat';
import { fitSecondary } from '@/domain/goals';
import { ageFromBirthYear } from '@/domain/nutrition';
import { computePRs } from '@/domain/metrics';
import type { Exercise, ID, NutritionProfile, Routine, Workout } from '@/domain/types';
import { t } from '@/i18n';
import { useData } from './useData';

const LIBRARY = new Map(EXERCISES.map((e) => [e.id, e]));

export const UNKNOWN_EXERCISE: Exercise = {
  id: 'unknown',
  name: 'Deleted exercise',
  section: 'custom',
  group: 'custom',
  kind: 'weight',
  primary: [],
  secondary: [],
  equipment: [],
  instructions: [],
  mistakes: [],
  recommended: { sets: 3, reps: '10', restSec: 90 },
};

export type ExerciseLookup = (id: ID) => Exercise;

/** Lookup across library + user-created exercises, in the current language. */
export function makeLookup(custom: Exercise[]): ExerciseLookup {
  const customMap = new Map(custom.map((e) => [e.id, e]));
  return (id) => {
    const lib = LIBRARY.get(id);
    if (lib) return localizeExercise(lib);
    return customMap.get(id) ?? { ...UNKNOWN_EXERCISE, id, name: t('common.deletedExercise') };
  };
}

/** Stable lookup across library + user-created exercises. */
export function useExerciseLookup(): ExerciseLookup {
  const custom = useData((s) => s.customExercises);
  return useMemo(() => makeLookup(custom), [custom]);
}

export function useAllExercises(): Exercise[] {
  const custom = useData((s) => s.customExercises);
  return useMemo(() => [...EXERCISES.map(localizeExercise), ...custom], [custom]);
}

/** Primary/secondary goals and age from the nutrition profile (null until set). */
function goalExtras(n: NutritionProfile | null) {
  if (!n) return { goals: null, age: null };
  return { goals: { primary: n.goal, secondary: fitSecondary(n.goal, n.secondaryGoal) }, age: ageFromBirthYear(n.birthYear) };
}

/**
 * Everything recommendations are tailored to: where the user trains, home gear, experience,
 * goals and age (null until onboarding sets where they train).
 */
export function useTrainingPrefs(): TrainingPrefs | null {
  const place = useData((s) => s.settings.workoutPlace);
  const gear = useData((s) => s.settings.homeGear);
  const level = useData((s) => s.settings.experience);
  const nutrition = useData((s) => s.nutrition);
  return useMemo(
    () => prefsOf({ workoutPlace: place, homeGear: gear, experience: level }, goalExtras(nutrition)),
    [place, gear, level, nutrition],
  );
}

/** Library + custom exercises that fit the user's preferences. */
export function useCompatibleExercises(): Exercise[] {
  const all = useAllExercises();
  const prefs = useTrainingPrefs();
  return useMemo(() => all.filter((e) => isCompatible(e, prefs)), [all, prefs]);
}

/** Saved routines containing exercises the user can't do with their current preferences. */
export function useRoutineConflicts() {
  const routines = useData((s) => s.routines);
  const all = useAllExercises();
  const lookup = useExerciseLookup();
  const prefs = useTrainingPrefs();
  return useMemo(() => routineConflicts(routines, lookup, all, prefs), [routines, lookup, all, prefs]);
}

/** The same check outside React, from the latest saved state (after a preference change). */
export function conflictsNow() {
  const { customExercises, routines, settings, nutrition } = useData.getState();
  const all = [...EXERCISES.map(localizeExercise), ...customExercises];
  return routineConflicts(routines, makeLookup(customExercises), all, prefsOf(settings, goalExtras(nutrition)));
}

/** PR events and all-time bests, recomputed only when history changes. */
export function usePRs() {
  const workouts = useData((s) => s.workouts);
  const lookup = useExerciseLookup();
  return useMemo(() => computePRs(workouts, (id) => lookup(id).kind), [workouts, lookup]);
}

export interface TodayPlan {
  splitName: string | null;
  routine: Routine | null;
  isRestDay: boolean;
  doneToday: Workout | null;
}

export function useTodayPlan(now = new Date()): TodayPlan {
  const { settings, splits, routines, workouts } = useData();
  const today = toLocalDate(now);
  return useMemo(() => {
    const split = splits.find((s) => s.id === settings.activeSplitId) ?? null;
    const routineId = split ? split.days[weekdayIndex(now)] : null;
    const routine = routineId ? routines.find((r) => r.id === routineId) ?? null : null;
    const doneToday =
      [...workouts].reverse().find((w) => w.endedAt && toLocalDate(w.startedAt) === today) ?? null;
    return { splitName: split?.name ?? null, routine, isRestDay: !!split && !routine, doneToday };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings.activeSplitId, splits, routines, workouts, today]);
}

export const sortedWorkouts = (ws: Workout[]) => ws.filter((w) => w.endedAt).sort((a, b) => b.startedAt.localeCompare(a.startedAt));
