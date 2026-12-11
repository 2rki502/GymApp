import { afterEach, describe, expect, it } from 'vitest';
import { EXERCISES } from '@/data/exercises';
import { localizeTemplate } from '@/data/localize';
import { HOME_PROGRAM_DEFS, homeCategoryRoutines, programSets, programsFor, programTier, recommendedProgramId, routineCategory, routineKind } from '@/data/plans';
import { HOME_ROUTINES, SPLIT_PRESETS } from '@/data/templates';
import { setLang } from '@/i18n';
import { categoryLabel, GYM_TERMS, HOME_CATEGORIES, homeCategory, kindLabel, workoutKind } from './workoutNames';
import type { HomeGear, Level } from './types';

const byId = new Map(EXERCISES.map((e) => [e.id, e]));
const items = (pairs: [string, number][]) => pairs.map(([id, sets]) => ({ ex: byId.get(id)!, sets }));
const kindOf = (pairs: [string, number][]) => workoutKind(items(pairs));
const catOf = (pairs: [string, number][]) => homeCategory(items(pairs));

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

  it('puts every workout in one home category, never a pair', () => {
    expect(catOf([['push-up', 4], ['decline-push-up', 3], ['diamond-push-up', 3], ['chair-dip', 2]])).toBe('chest');
    expect(catOf([['inverted-row', 4], ['band-row', 3], ['band-curl', 2]])).toBe('back');
    expect(catOf([['db-shoulder-press', 3], ['lateral-raise', 3], ['band-face-pull', 3]])).toBe('shoulders');
    expect(catOf([['db-curl', 3], ['band-pushdown', 3], ['hammer-curl', 3]])).toBe('arms');
    expect(catOf([['plank', 3], ['crunch', 3], ['russian-twist', 3]])).toBe('core');
    expect(catOf([['goblet-squat', 4], ['db-rdl', 3], ['split-squat', 3], ['calf-raise', 3]])).toBe('legs');
    expect(catOf([['glute-bridge', 4], ['donkey-kick', 3], ['band-kickback', 3], ['goblet-squat', 2]])).toBe('glutes');
    expect(catOf([['bodyweight-squat', 3], ['push-up', 3], ['inverted-row', 3], ['plank', 3]])).toBe('fullbody');
    expect(catOf([['burpee', 3], ['jumping-jack', 3], ['mountain-climber', 3], ['crunch', 2]])).toBe('cardio');
    expect(catOf([['cat-cow', 2], ['standing-quad-stretch', 2]])).toBe('stretch');
  });

  it('names every home library routine with a single category that fits', () => {
    for (const tpl of HOME_ROUTINES) {
      expect(tpl.name, tpl.id).not.toMatch(/ & (Back|Shoulders|Glutes|Triceps|Biceps|Arms|Core)/);
      const label = categoryLabel(routineCategory(tpl.exercises));
      // A name that names a muscle group names the right one.
      for (const c of HOME_CATEGORIES) if (c !== 'fullbody' && tpl.name.endsWith(categoryLabel(c))) expect(label, tpl.id).toBe(categoryLabel(c));
    }
    expect(routineCategory(HOME_ROUTINES.find((r) => r.id === 'tpl-stretch')!.exercises)).toBe('stretch');
    expect(routineCategory(HOME_ROUTINES.find((r) => r.id === 'tpl-band-glutes')!.exercises)).toBe('glutes');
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

  it('offers one workout for every home category, each true to its name', () => {
    for (const level of LEVELS)
      for (const gear of GEAR)
        for (const goals of [null, { primary: 'fitness' as const, secondary: null }, { primary: 'maintain' as const, secondary: 'muscle' as const }]) {
          const all = homeCategoryRoutines({ env: 'home', gear, level, goals });
          expect(all.map((r) => r.key)).toEqual(HOME_CATEGORIES);
          for (const r of all) {
            const where = `${r.key} ${level} ${gear.join('+')} ${goals?.primary ?? '-'}`;
            expect(r.name, where).toBe(categoryLabel(r.key as never));
            expect(routineCategory(r.exercises), where).toBe(r.key);
            expect(r.exercises.length, where).toBeGreaterThanOrEqual(3);
          }
        }
  });

  it('builds home programs from single-category days only', () => {
    const names = new Set(HOME_CATEGORIES.map(categoryLabel));
    for (const gear of GEAR)
      for (const p of programsFor({ env: 'home', gear, level: 'Intermediate' })) {
        for (const r of p.routines) {
          expect(names.has(r.name), `${p.id} ${r.name}`).toBe(true);
          expect(r.name, r.name).not.toMatch(/&/);
        }
        for (const d of p.days) if (d) expect(p.routines.some((r) => r.key === d)).toBe(true);
      }
    const [fb, four, six] = programsFor({ env: 'home', gear: ['none'], level: 'Intermediate' });
    expect(fb.routines.map((r) => r.name)).toEqual(['Full Body']);
    expect(four.days).toEqual(['chest', 'back', null, 'legs', 'shoulders', null, null]);
    expect(six.days).toEqual(['chest', 'back', 'legs', 'shoulders', 'arms', 'glutes', null]);
  });

  it('localises home categories', () => {
    setLang('ar');
    const four = programsFor({ env: 'home', gear: [], level: 'Intermediate' }).find((x) => x.id === 'ul-home')!;
    expect(four.routines.map((r) => r.name)).toEqual(['الصدر', 'الظهر', 'الأكتاف', 'الأرجل']);
  });

  it('builds a plan per environment when training at both', () => {
    const sets = programSets({ place: 'both', gear: ['none'], level: 'Beginner' });
    expect(sets.map((x) => x.env)).toEqual(['gym', 'home']);
    expect(sets[0].programs[0].routines[0].name).toBe('Push');
    expect(sets[1].programs[0].routines[0].name).toBe('Full Body');
  });
});

describe('home schedules', () => {
  it('never trains the same muscles two days running', () => {
    const lower = new Set(['legs', 'glutes']);
    for (const p of HOME_PROGRAM_DEFS)
      for (let i = 0; i < 7; i++) {
        const [a, b] = [p.week[i], p.week[(i + 1) % 7]];
        if (a && b) expect(a === b, `${p.id} day ${i}`).toBe(false);
        if (a && b) expect(lower.has(a) && lower.has(b), `${p.id} day ${i}`).toBe(false);
      }
  });

  it('matches every home program to a level', () => {
    expect(HOME_PROGRAM_DEFS.map((p) => p.week.filter(Boolean).length)).toEqual([3, 4, 6]);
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
