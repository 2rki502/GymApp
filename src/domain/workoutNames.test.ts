import { afterEach, describe, expect, it } from 'vitest';
import { EXERCISES } from '@/data/exercises';
import { localizeTemplate } from '@/data/localize';
import { HOME_PROGRAM_DEFS, programSets, programsFor, programTier, recommendedProgramId, routineKind } from '@/data/plans';
import { HOME_ROUTINES, SPLIT_PRESETS } from '@/data/templates';
import { setLang } from '@/i18n';
import { GYM_TERMS, kindLabel, workoutKind, type WorkoutKind } from './workoutNames';
import type { HomeGear, Level } from './types';

const byId = new Map(EXERCISES.map((e) => [e.id, e]));
const kindOf = (pairs: [string, number][]) => workoutKind(pairs.map(([id, sets]) => ({ ex: byId.get(id)!, sets })));

const GEAR: HomeGear[][] = [[], ['none'], ['none', 'dumbbells'], ['bands'], ['mat'], ['pullupBar'], ['none', 'dumbbells', 'bands', 'pullupBar'], ['dumbbells', 'bench', 'barbell', 'plates', 'pullupBar', 'kettlebells', 'bands', 'mat']];
const LEVELS: Level[] = ['Beginner', 'Intermediate', 'Advanced'];

afterEach(() => setLang('en'));

describe('naming a workout from what it trains', () => {
  it('names muscle pairs', () => {
    expect(kindOf([['push-up', 4], ['decline-push-up', 3], ['diamond-push-up', 3], ['chair-dip', 3]])).toBe('chest_triceps');
    expect(kindOf([['inverted-row', 4], ['band-row', 3], ['band-curl', 3], ['towel-curl', 3]])).toBe('back_biceps');
    expect(kindOf([['push-up', 4], ['inverted-row', 4], ['band-chest-press', 3], ['band-row', 3]])).toBe('chest_back');
    expect(kindOf([['db-shoulder-press', 3], ['lateral-raise', 3], ['db-curl', 3], ['band-pushdown', 3]])).toBe('arms_shoulders');
    expect(kindOf([['goblet-squat', 4], ['db-rdl', 3], ['split-squat', 3], ['glute-bridge', 3], ['calf-raise', 3]])).toBe('legs_glutes');
  });

  it('never calls a mostly-chest workout "Arms"', () => {
    // A push day: chest first, shoulders second, a little triceps.
    const push = kindOf([['bench-press', 4], ['overhead-press', 3], ['incline-db-press', 3], ['lateral-raise', 3], ['tricep-pushdown', 3]]);
    expect(push).toBe('chest_shoulders');
    expect(kindLabel(push)).toBe('Chest & Shoulders');
  });

  it('recognises full body, core, cardio and stretching', () => {
    expect(kindOf([['bodyweight-squat', 3], ['push-up', 3], ['inverted-row', 3], ['plank', 3]])).toBe('fullbody');
    expect(kindOf([['plank', 3], ['crunch', 3], ['russian-twist', 3], ['dead-bug', 3]])).toBe('core');
    expect(kindOf([['burpee', 3], ['jumping-jack', 3], ['mountain-climber', 3], ['crunch', 2]])).toBe('cardio');
    expect(kindOf([['cat-cow', 2], ['standing-quad-stretch', 2], ['chest-opener-stretch', 2]])).toBe('stretch');
    expect(kindOf([['standing-quad-stretch', 2], ['hip-flexor-stretch', 2]])).toBe('mobility');
  });

  it('names every home library routine for what it trains', () => {
    for (const tpl of HOME_ROUTINES) {
      const kind = routineKind(tpl.exercises);
      // A name that mentions muscles must be the right ones.
      if (/&/.test(tpl.name)) expect(tpl.name, tpl.id).toContain(kindLabel(kind));
    }
    expect(routineKind(HOME_ROUTINES.find((r) => r.id === 'tpl-stretch')!.exercises)).toBe('stretch');
  });
});

describe('home and gym speak different languages', () => {
  it('keeps the classic gym terms for gym programs', () => {
    const gym = programsFor({ env: 'gym', gear: [], level: 'Intermediate' });
    expect(gym.map((p) => p.name)).toEqual(['Push / Pull / Legs', 'Upper / Lower', 'Full Body 3×', 'Body Part Split']);
    expect(gym[0].routines.map((r) => r.name)).toEqual(['Push', 'Pull', 'Legs']);
    expect(gym[3].routines.map((r) => r.name)).toEqual(['Chest & Triceps', 'Back & Biceps', 'Legs', 'Shoulders & Arms']);
  });

  it('gym body-part names match their exercises', () => {
    const bps = SPLIT_PRESETS.find((p) => p.id === 'bps')!;
    expect(bps.routines.map((r) => routineKind(r.exercises))).toEqual(['chest_triceps', 'back_biceps', 'legs_glutes', 'arms_shoulders']);
  });

  it('tells split terms from exercise names', () => {
    for (const bad of ['Push', 'Pull Day', 'Upper / Lower', 'PPL', 'دفع', 'علوي / سفلي']) expect(bad).toMatch(GYM_TERMS);
    for (const ok of ['Archer push-ups', 'Pull-Up', 'Chest & Back', 'ادفع بيديك', 'الصدر والظهر']) expect(ok).not.toMatch(GYM_TERMS);
  });

  it('never uses gym terms at home, in either language', () => {
    for (const lang of ['en', 'ar'] as const) {
      setLang(lang);
      for (const level of LEVELS)
        for (const gear of GEAR)
          for (const p of programsFor({ env: 'home', gear, level, goals: { primary: 'lose', secondary: 'muscle' } })) {
            expect(p.name, p.name).not.toMatch(GYM_TERMS);
            expect(p.description, p.description).not.toMatch(GYM_TERMS);
            for (const r of p.routines) expect(r.name, `${p.id} ${r.name}`).not.toMatch(GYM_TERMS);
          }
      for (const raw of HOME_ROUTINES) {
        const tpl = localizeTemplate(raw);
        expect(tpl.name, raw.id).not.toMatch(GYM_TERMS);
        expect(tpl.description, raw.id).not.toMatch(GYM_TERMS);
      }
    }
  });

  it('names home workouts the same way whatever equipment, level or goal', () => {
    const expected: Record<string, WorkoutKind[]> = {
      'fb-home': ['fullbody', 'fullbody'],
      'ul-home': ['chest_back', 'legs_glutes', 'arms_shoulders', 'fullbody'],
      'ppl-home': ['chest_triceps', 'back_biceps', 'legs_glutes', 'arms_shoulders', 'fullbody'],
    };
    for (const level of LEVELS)
      for (const gear of GEAR)
        for (const goals of [null, { primary: 'fitness' as const, secondary: null }, { primary: 'maintain' as const, secondary: 'muscle' as const }])
          for (const p of programsFor({ env: 'home', gear, level, goals })) {
            const names = p.routines.map((r) => r.name);
            expect(names, `${p.id} ${level} ${gear.join('+')}`).toEqual(
              expected[p.id].map((k, i, all) => (all.filter((x) => x === k).length > 1 ? `${kindLabel(k)} ${'AB'[all.slice(0, i).filter((x) => x === k).length]}` : kindLabel(k))),
            );
          }
  });

  it('gives each home workout a name from its own exercises', () => {
    for (const gear of GEAR)
      for (const p of programsFor({ env: 'home', gear, level: 'Intermediate' }))
        for (const r of p.routines) expect(r.name.startsWith(kindLabel(routineKind(r.exercises))), `${p.id} ${r.name}`).toBe(true);
  });

  it('localises home workout names', () => {
    setLang('ar');
    const p = programsFor({ env: 'home', gear: [], level: 'Intermediate' }).find((x) => x.id === 'ul-home')!;
    expect(p.routines.map((r) => r.name)).toEqual(['الصدر والظهر', 'الأرجل والأرداف', 'الذراعان والأكتاف', 'تمرين كامل الجسم']);
  });

  it('builds a plan per environment when training at both', () => {
    const sets = programSets({ place: 'both', gear: ['none'], level: 'Beginner' });
    expect(sets.map((x) => x.env)).toEqual(['gym', 'home']);
    expect(sets[0].programs[0].routines[0].name).toBe('Push');
    expect(sets[1].programs[0].routines[0].name).toBe('Full Body Workout A');
  });
});

describe('home schedules', () => {
  it('never trains the same muscles two days running', () => {
    for (const p of programsFor({ env: 'home', gear: ['none', 'dumbbells'], level: 'Advanced' })) {
      const kinds = new Map(p.routines.map((r) => [r.key, routineKind(r.exercises)]));
      const week = p.days.map((d) => (d ? kinds.get(d)! : null));
      for (let i = 0; i < 7; i++) {
        const [a, b] = [week[i], week[(i + 1) % 7]];
        if (a && b) expect(a === b && a !== 'fullbody', `${p.id} day ${i}`).toBe(false);
        // Leg days are never back to back.
        if (a && b) expect(a.startsWith('legs') && b.startsWith('legs'), `${p.id} day ${i}`).toBe(false);
      }
    }
  });

  it('matches every home program to a training-days count and a level', () => {
    for (const p of HOME_PROGRAM_DEFS) expect(p.week.filter(Boolean).length).toBe(p.days);
    expect(recommendedProgramId('Beginner')).toBe(programTier('fb-home'));
    expect(recommendedProgramId('Advanced')).toBe(programTier('ppl-home'));
    expect(programTier('bps')).toBe('bps');
  });

  it('uses the same exercise records at home and at the gym', () => {
    const home = new Set(programsFor({ env: 'home', gear: ['none', 'dumbbells', 'pullupBar'], level: 'Intermediate' }).flatMap((p) => p.routines.flatMap((r) => r.exercises.map((x) => x.exerciseId))));
    const gym = new Set(programsFor({ env: 'gym', gear: [], level: 'Intermediate' }).flatMap((p) => p.routines.flatMap((r) => r.exercises.map((x) => x.exerciseId))));
    for (const id of [...home, ...gym]) expect(byId.has(id), id).toBe(true);
    // Pull-ups and dumbbell exercises are shared, not duplicated per environment.
    expect([...home].filter((id) => gym.has(id)).length).toBeGreaterThan(3);
  });
});
