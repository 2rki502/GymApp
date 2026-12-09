import { beforeEach, describe, expect, it } from 'vitest';
import {
  availableIn, discoverExercises, envClass, HOME_GEAR, isCompatible, LEVELS, missingAtHome, routineConflicts, suggestAlternatives,
  swapInRoutine, toggleGear, upgradeGear, type TrainingPrefs,
} from '@/domain/compat';
import type { Exercise, HomeGear, Level, Routine } from '@/domain/types';
import { makeBackup, parseBackup } from '@/lib/backup';
import { makeLookup } from '@/store/selectors';
import { migrateData, useData } from '@/store/useData';
import { EXERCISES } from './exercises';
import { fillSlots, homeRoutinesFor, PROGRAM_DEFS, programsFor } from './plans';
import { HOME_ROUTINES, SPLIT_PRESETS } from './templates';

const byId = new Map(EXERCISES.map((e) => [e.id, e]));
const ex = (id: string) => byId.get(id)!;
const prefs = (place: TrainingPrefs['place'], gear: HomeGear[] = ['none'], level: Level | null = 'Intermediate'): TrainingPrefs => ({ place, gear, level });
const ALL_GEAR = HOME_GEAR.filter((g) => g !== 'none');
const GEAR_SETS: HomeGear[][] = [['none'], ['dumbbells'], ['bands'], ['pullupBar'], ['dumbbells', 'bench'], ['kettlebells'], ['barbell', 'bench'], ['other'], ALL_GEAR];
const view = (p: TrainingPrefs) => EXERCISES.filter((e) => isCompatible(e, p));

describe('exercise classification', () => {
  it('gives every exercise a place it can be done, from known equipment', () => {
    for (const e of EXERCISES) {
      expect(e.envs?.length, e.id).toBeGreaterThan(0);
      expect(e.requires, e.id).toBeDefined();
    }
  });

  it('sorts the library into Gym Only, Home Only and Gym & Home', () => {
    const count = { gym: 0, home: 0, both: 0 };
    for (const e of EXERCISES) count[envClass(e)]++;
    expect(count.gym + count.home + count.both).toBe(EXERCISES.length);
    // Shared exercises are the norm; one entry each, never a copy per environment.
    expect(count.both).toBeGreaterThan(count.gym + count.home);
    expect(new Set(EXERCISES.map((e) => e.id)).size).toBe(EXERCISES.length);
  });

  it('classifies the examples correctly', () => {
    for (const id of ['push-up', 'pull-up', 'bodyweight-squat', 'reverse-lunge', 'plank', 'crunch', 'burpee', 'goblet-squat', 'db-curl', 'lateral-raise', 'band-row', 'band-squat']) {
      expect(envClass(ex(id)), id).toBe('both');
    }
    for (const id of ['leg-press', 'lat-pulldown', 'cable-crossover', 'tricep-pushdown', 'machine-chest-press', 'leg-curl']) expect(envClass(ex(id)), id).toBe('gym');
    for (const id of ['chair-dip', 'towel-curl', 'inverted-row', 'db-floor-press']) expect(envClass(ex(id)), id).toBe('home');
  });

  it('records required and optional equipment', () => {
    expect(ex('pull-up').requires).toEqual([['pullupBar']]);
    expect(ex('back-squat').requires).toEqual([['barbell']]);
    expect(ex('goblet-squat').requires).toEqual([['dumbbells', 'kettlebells']]);
    expect(ex('push-up').requires).toEqual([]);
    expect(ex('russian-twist').optional).toEqual(['dumbbells', 'kettlebells', 'plates']);
    expect(ex('bulgarian-split-squat').optional).toContain('bench');
  });
});

describe('filtering by where you train', () => {
  it('gym users get gym and shared exercises, never home-only ones', () => {
    const list = view(prefs('gym'));
    expect(list.some((e) => envClass(e) === 'home')).toBe(false);
    for (const e of EXERCISES) if (envClass(e) !== 'home') expect(list, e.id).toContain(e);
  });

  it('home users never get machines, cables or gear they lack', () => {
    for (const gear of GEAR_SETS) {
      for (const e of view(prefs('home', gear))) {
        expect(envClass(e), e.id).not.toBe('gym');
        expect(missingAtHome(e, gear), `${e.id} with ${gear}`).toEqual([]);
      }
    }
  });

  it('keeps bodyweight exercises available everywhere', () => {
    const bodyweight = EXERCISES.filter((e) => e.requires!.length === 0);
    expect(bodyweight.length).toBeGreaterThan(40);
    for (const p of [prefs('gym'), prefs('home', ['none']), prefs('home', ['barbell']), prefs('both', ['none'])]) {
      const list = view(p);
      for (const e of bodyweight) if (envClass(e) === 'both') expect(list, `${e.id} for ${p.place}`).toContain(e);
    }
  });

  it('offers pull-ups at home only with a pull-up bar', () => {
    expect(isCompatible(ex('pull-up'), prefs('gym'))).toBe(true);
    expect(isCompatible(ex('pull-up'), prefs('home', ['none']))).toBe(false);
    expect(isCompatible(ex('pull-up'), prefs('home', ['pullupBar']))).toBe(true);
  });

  it('offers dumbbell exercises in both places when dumbbells are owned', () => {
    const db = EXERCISES.filter((e) => e.requires!.length === 1 && e.requires![0].includes('dumbbells') && envClass(e) === 'both');
    expect(db.length).toBeGreaterThan(20);
    for (const e of db) {
      expect(isCompatible(e, prefs('gym')), e.id).toBe(true);
      expect(isCompatible(e, prefs('home', ['dumbbells'])), e.id).toBe(true);
      expect(isCompatible(e, prefs('home', ['bands'])), e.id).toBe(false);
    }
  });

  it('counts "Other equipment" as an ab wheel and dip station', () => {
    expect(isCompatible(ex('ab-wheel'), prefs('home', ['none']))).toBe(false);
    expect(isCompatible(ex('ab-wheel'), prefs('home', ['other']))).toBe(true);
    expect(isCompatible(ex('chest-dip'), prefs('home', ['other']))).toBe(true);
  });

  it('gives "Both" every gym and every fitting home exercise, once each', () => {
    const both = view(prefs('both', ['dumbbells']));
    const gym = view(prefs('gym'));
    const home = view(prefs('home', ['dumbbells']));
    expect(new Set(both)).toEqual(new Set([...gym, ...home]));
    expect(new Set(both).size).toBe(both.length);
    // Each section on its own: gym = everything a gym allows; home = what fits the gear.
    expect(EXERCISES.filter((e) => availableIn(e, 'gym', []))).toEqual(gym);
    expect(EXERCISES.filter((e) => availableIn(e, 'home', ['dumbbells']))).toEqual(home);
  });

  it('shows everything before preferences are set, and custom exercises always', () => {
    expect(view({ place: 'gym', gear: [], level: null }).length).toBeLessThan(EXERCISES.length);
    expect(EXERCISES.every((e) => isCompatible(e, null))).toBe(true);
    const custom: Exercise = { ...ex('push-up'), id: 'custom-1', custom: true, envs: undefined, requires: undefined };
    expect(isCompatible(custom, prefs('home', ['none']))).toBe(true);
  });

  it('lists every home-capable exercise in a Home library group', () => {
    for (const e of EXERCISES) if (e.envs!.includes('home')) expect(e.homeGroup, e.id).toBeDefined();
  });

  it('lets bodyweight combine freely with any equipment', () => {
    // Selecting equipment never clears bodyweight, and selecting bodyweight never clears equipment.
    expect(toggleGear(['none'], 'dumbbells')).toEqual(['none', 'dumbbells']);
    expect(toggleGear(['bands', 'dumbbells'], 'none')).toEqual(['none', 'dumbbells', 'bands']);
    expect(toggleGear(['bands'], 'dumbbells')).toEqual(['dumbbells', 'bands']);
    expect(toggleGear(['dumbbells', 'bands'], 'bands')).toEqual(['dumbbells']);
    expect(toggleGear(['none', 'dumbbells'], 'none')).toEqual(['dumbbells']);
    // Every option can be on at once, and all can be turned off again.
    let all: HomeGear[] = [];
    for (const g of HOME_GEAR) all = toggleGear(all, g);
    expect(all).toEqual(HOME_GEAR);
    for (const g of HOME_GEAR) all = toggleGear(all, g);
    expect(all).toEqual([]);
  });

  it('keeps bodyweight exercises available whatever equipment is selected', () => {
    const bodyweight = ['push-up', 'plank', 'bodyweight-squat', 'reverse-lunge'];
    for (const gear of [[], ['none'], ['dumbbells'], ['none', 'dumbbells', 'bands'], ALL_GEAR] as HomeGear[][]) {
      for (const id of bodyweight) expect(isCompatible(ex(id), prefs('home', gear)), `${id} with ${gear}`).toBe(true);
    }
  });

  it('treats no selection as bodyweight only', () => {
    const none = view(prefs('home', []));
    expect(none.map((e) => e.id).sort()).toEqual(view(prefs('home', ['none'])).map((e) => e.id).sort());
    expect(none.every((e) => missingAtHome(e, []).length === 0)).toBe(true);
  });

  it('recommends equipment exercises only with that equipment', () => {
    expect(isCompatible(ex('db-curl'), prefs('home', ['none', 'bands']))).toBe(false);
    expect(isCompatible(ex('db-curl'), prefs('home', ['none', 'dumbbells']))).toBe(true);
    expect(isCompatible(ex('band-row'), prefs('home', ['none', 'dumbbells']))).toBe(false);
  });

  it('upgrades the old "Barbell and weights" option to barbell plus plates, once', () => {
    expect(upgradeGear(['dumbbells', 'barbell'])).toEqual(['dumbbells', 'barbell', 'plates']);
    expect(upgradeGear(['dumbbells'])).toEqual(['dumbbells']);
    expect(migrateData({ settings: { homeGear: ['barbell'] as HomeGear[] } }, 1).settings.homeGear).toEqual(['barbell', 'plates']);
    // Already on the new schema: a user who removed plates keeps them removed.
    expect(migrateData({ settings: { homeGear: ['barbell'] as HomeGear[] } }, 2).settings.homeGear).toEqual(['barbell']);
  });
});

describe('alternatives', () => {
  const all = EXERCISES;
  it('only suggest exercises that fit, never the exercise itself or repeats', () => {
    for (const p of [prefs('gym'), prefs('home', ['none'], 'Beginner'), prefs('home', ['dumbbells']), prefs('both', ['bands'])]) {
      for (const e of all) {
        const alts = suggestAlternatives(e, all, p, 3);
        expect(new Set(alts.map((a) => a.id)).size, e.id).toBe(alts.length);
        for (const a of alts) {
          expect(a.id, e.id).not.toBe(e.id);
          expect(isCompatible(a, p), `${a.id} for ${e.id}`).toBe(true);
        }
      }
    }
  });

  it('offer a no-equipment swap for every exercise that needs equipment', () => {
    for (const e of all) {
      if (!e.requires!.length) continue;
      expect(suggestAlternatives(e, all, prefs('home', ['none'], 'Advanced'), 3).length, e.id).toBeGreaterThan(0);
    }
  });

  it('put the curated alternatives first when they fit', () => {
    const alts = suggestAlternatives(ex('bench-press'), all, prefs('home', ['dumbbells']), 3).map((a) => a.id);
    expect(alts.slice(0, 2)).toEqual(['db-floor-press', 'push-up']);
  });

  it('hold back exercises far above a beginner', () => {
    const alts = suggestAlternatives(ex('push-up'), all, prefs('home', ['none'], 'Beginner'), 5);
    expect(alts.every((a) => a.level !== 'Advanced')).toBe(true);
  });
});

describe('workout plan generator', () => {
  const ENVS = ['gym', 'home'] as const;

  it('builds every program from exercises the user can do, without repeats', () => {
    for (const env of ENVS) {
      for (const gear of env === 'gym' ? [[] as HomeGear[]] : GEAR_SETS) {
        for (const level of LEVELS) {
          for (const p of programsFor({ env, gear, level })) {
            for (const r of p.routines) {
              const ids = r.exercises.map((x) => x.exerciseId);
              expect(new Set(ids).size, `${p.id}/${r.key} ${gear}`).toBe(ids.length);
              expect(ids.length, `${p.id}/${r.key} ${gear} ${level}`).toBeGreaterThanOrEqual(4);
              for (const id of ids) expect(availableIn(ex(id), env, gear), `${id} in ${p.id} (${env}, ${gear})`).toBe(true);
            }
          }
        }
      }
    }
  });

  it('keeps the classic gym programs for intermediate lifters', () => {
    const gym = programsFor({ env: 'gym', gear: [], level: 'Intermediate' });
    for (const classic of SPLIT_PRESETS) {
      const made = gym.find((p) => p.id === classic.id)!;
      expect(made.days).toEqual(classic.days);
      for (const r of classic.routines) expect(made.routines.find((x) => x.key === r.key)!.exercises, `${classic.id}/${r.key}`).toEqual(r.exercises);
    }
  });

  it('uses the home equipment it is given', () => {
    const exercises = (gear: HomeGear[]) => programsFor({ env: 'home', gear, level: 'Intermediate' }).flatMap((p) => p.routines.flatMap((r) => r.exercises.map((x) => x.exerciseId)));
    expect(exercises(['barbell', 'bench'])).toContain('bench-press');
    expect(exercises(['dumbbells'])).toContain('db-floor-press');
    expect(exercises(['bands'])).toContain('band-chest-press');
    expect(exercises(['none'])).toContain('push-up');
    expect(exercises(['none']).some((id) => ex(id).requires!.length > 0)).toBe(false);
  });

  it('gives beginners fewer sets and no advanced lifts when an easier option exists', () => {
    const slots = PROGRAM_DEFS.find((p) => p.id === 'fb')!.routines.fb;
    const beginner = fillSlots(slots, { env: 'gym', gear: [], level: 'Beginner' });
    expect(beginner.map((x) => x.exerciseId)).not.toContain('deadlift');
    expect(beginner[0].sets).toBe(2);
  });

  it('lists only the home routines the user has equipment for', () => {
    expect(homeRoutinesFor(null)).toEqual(HOME_ROUTINES);
    expect(homeRoutinesFor(ALL_GEAR)).toEqual(HOME_ROUTINES);
    const none = homeRoutinesFor(['none']);
    expect(none.length).toBeGreaterThan(3);
    for (const tpl of none) for (const x of tpl.exercises) expect(ex(x.exerciseId).requires, `${tpl.id}: ${x.exerciseId}`).toEqual([]);
    expect(none.some((tpl) => tpl.id === 'tpl-calisthenics')).toBe(false);
    expect(homeRoutinesFor(['pullupBar']).some((tpl) => tpl.id === 'tpl-calisthenics')).toBe(true);
  });
});

describe('discovery', () => {
  it('picks varied exercises that fit, skipping recent ones, stable within a day', () => {
    const p = prefs('home', ['bands'], 'Beginner');
    const recent = new Set(['band-row', 'push-up']);
    const a = discoverExercises(EXERCISES, p, recent, 20261209, 6);
    expect(a).toHaveLength(6);
    expect(discoverExercises(EXERCISES, p, recent, 20261209, 6)).toEqual(a);
    expect(new Set(a.map((e) => e.area)).size).toBeGreaterThanOrEqual(4);
    for (const e of a) {
      expect(isCompatible(e, p)).toBe(true);
      expect(recent.has(e.id)).toBe(false);
      expect(e.level).not.toBe('Advanced');
    }
    expect(discoverExercises(EXERCISES, p, recent, 20261210, 6)).not.toEqual(a);
  });
});

describe('changing preferences', () => {
  const S = () => useData.getState();
  beforeEach(() => S().resetAll());

  const routine: Routine = {
    id: 'r1', name: 'Push', color: 'orange', createdAt: '', updatedAt: '',
    exercises: [
      { id: 'a', exerciseId: 'bench-press', sets: 4, reps: '5-8', restSec: 150, weight: 80 },
      { id: 'b', exerciseId: 'tricep-pushdown', sets: 3, reps: '10-12', restSec: 60 },
      { id: 'c', exerciseId: 'push-up', sets: 3, reps: '10', restSec: 60 },
    ],
  };

  it('flags routine exercises that no longer fit, with swaps, without changing them', () => {
    const lookup = makeLookup([]);
    expect(routineConflicts([routine], lookup, EXERCISES, prefs('gym'))).toEqual([]);
    const c = routineConflicts([routine], lookup, EXERCISES, prefs('home', ['none']));
    expect(c).toHaveLength(1);
    expect(c[0].items.map((i) => i.exercise.id)).toEqual(['bench-press', 'tricep-pushdown']);
    // Swaps fit the user and aren't already in the routine.
    for (const i of c[0].items) {
      expect(i.swaps.length).toBeGreaterThan(0);
      for (const s of i.swaps) {
        expect(isCompatible(s, prefs('home', ['none']))).toBe(true);
        expect(s.id).not.toBe('push-up');
      }
    }
    expect(routine.exercises[0].exerciseId).toBe('bench-press');
  });

  it('swaps one exercise in place, keeping sets, rest and the others', () => {
    const swapped = swapInRoutine(routine, 'b', ex('diamond-push-up'), ex('tricep-pushdown'));
    expect(swapped.exercises.map((e) => e.exerciseId)).toEqual(['bench-press', 'diamond-push-up', 'push-up']);
    expect(swapped.exercises[1]).toMatchObject({ id: 'b', sets: 3, restSec: 60, reps: '10-12' });
    const timed = swapInRoutine(routine, 'a', ex('plank'), ex('bench-press'));
    expect(timed.exercises[0]).toMatchObject({ exerciseId: 'plank', reps: ex('plank').recommended.reps, sets: 4 });
    expect('weight' in timed.exercises[0]).toBe(false);
  });

  it('keeps history, routines, splits and records when preferences change', () => {
    S().replaceAll({ ...S(), routines: [routine], workouts: [{ id: 'w1', name: 'Push', startedAt: '2026-12-01T10:00:00Z', endedAt: '2026-12-01T11:00:00Z', exercises: [] }] });
    S().updateSettings({ workoutPlace: 'gym', homeGear: [], experience: 'Intermediate' });
    const before = { workouts: S().workouts, routines: S().routines, splits: S().splits, bodyWeights: S().bodyWeights };
    S().updateSettings({ workoutPlace: 'home', homeGear: ['none'] });
    S().updateSettings({ workoutPlace: 'both', homeGear: ['dumbbells', 'bands'], experience: 'Advanced' });
    expect({ workouts: S().workouts, routines: S().routines, splits: S().splits, bodyWeights: S().bodyWeights }).toEqual(before);
    expect(S().settings).toMatchObject({ workoutPlace: 'both', homeGear: ['dumbbells', 'bands'], experience: 'Advanced' });
  });

  it('saves preferences in backups and drops invalid ones on import', () => {
    S().updateSettings({ workoutPlace: 'home', homeGear: ['pullupBar', 'bands'], experience: 'Beginner' });
    const restored = parseBackup(JSON.stringify(makeBackup(S())));
    expect(restored.settings).toMatchObject({ workoutPlace: 'home', homeGear: ['pullupBar', 'bands'], experience: 'Beginner' });
    const bad = makeBackup(S());
    Object.assign(bad.data.settings, { workoutPlace: 'moon', homeGear: ['laser', 'bands'], experience: 'Pro' });
    expect(parseBackup(JSON.stringify(bad)).settings).toMatchObject({ workoutPlace: null, homeGear: ['bands'], experience: null });
  });
});
