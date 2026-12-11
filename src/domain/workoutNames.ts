/**
 * Workout categories and names that describe what a workout actually trains.
 *
 * Home and gym workouts speak different languages. Gym programs keep the classic training
 * terms (Push, Pull, Legs, Upper, Lower, Chest & Triceps). Home workouts use one simple
 * category each, never a combination: Chest, Back, Shoulders, Arms, Core, Legs, Glutes,
 * Full Body, Cardio or Stretching & Mobility (plus Rest for days off).
 *
 * Categories are worked out here from the exercises in a workout (their primary muscles,
 * weighted by sets), so a workout that is mostly chest is never called "Arms".
 */
import { t } from '@/i18n';
import type { AccentColor, Exercise, Muscle } from './types';

/** Body regions used for naming. Arms are split so "Chest & Triceps" can be told apart. */
export type Region = 'chest' | 'back' | 'shoulders' | 'triceps' | 'biceps' | 'forearms' | 'core' | 'legs' | 'glutes' | 'cardio' | 'mobility';

const REGION_OF: Record<Muscle, Region> = {
  chest: 'chest',
  'upper chest': 'chest',
  lats: 'back',
  'upper back': 'back',
  traps: 'back',
  'lower back': 'back',
  'front delts': 'shoulders',
  'side delts': 'shoulders',
  'rear delts': 'shoulders',
  triceps: 'triceps',
  biceps: 'biceps',
  forearms: 'forearms',
  abs: 'core',
  obliques: 'core',
  'hip flexors': 'core',
  quads: 'legs',
  hamstrings: 'legs',
  calves: 'legs',
  adductors: 'legs',
  glutes: 'glutes',
  cardio: 'cardio',
};

/** Coarse body parts, to tell a full-body stretch from a targeted one. */
const BODY_PART: Record<Region, 'upper' | 'trunk' | 'lower'> = {
  chest: 'upper', back: 'upper', shoulders: 'upper', triceps: 'upper', biceps: 'upper', forearms: 'upper',
  core: 'trunk', legs: 'lower', glutes: 'lower', cardio: 'trunk', mobility: 'trunk',
};

/** The categories a workout can fall into. Home uses these names directly. */
export type WorkoutKind =
  | 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs' | 'glutes'
  | 'chest_back' | 'chest_triceps' | 'back_biceps' | 'arms_shoulders' | 'legs_glutes'
  | 'chest_shoulders' | 'back_shoulders' | 'chest_arms' | 'back_arms' | 'legs_core'
  | 'fullbody' | 'cardio' | 'stretch' | 'mobility';

/** Body area of a workout part, for single and paired names. */
type Area = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs' | 'glutes';

/** Two areas that make a named pair, keyed alphabetically. */
const PAIRS: Partial<Record<string, WorkoutKind>> = {
  'back+chest': 'chest_back',
  'arms+shoulders': 'arms_shoulders',
  'glutes+legs': 'legs_glutes',
  'chest+shoulders': 'chest_shoulders',
  'back+shoulders': 'back_shoulders',
  'core+legs': 'legs_core',
};

export interface WorkoutItem {
  ex: Pick<Exercise, 'primary' | 'secondary' | 'area'>;
  /** Sets (or rounds) of the exercise: more sets count for more. */
  sets: number;
}

/** Share of the workout (0–1) that goes to each region, by sets and primary muscles. */
export function regionShares(items: WorkoutItem[]): Record<Region, number> {
  const out = { chest: 0, back: 0, shoulders: 0, triceps: 0, biceps: 0, forearms: 0, core: 0, legs: 0, glutes: 0, cardio: 0, mobility: 0 };
  let total = 0;
  for (const { ex, sets } of items) {
    const n = Math.max(1, sets);
    total += n;
    if (ex.area === 'mobility') {
      out.mobility += n;
      continue;
    }
    // Conditioning moves (jumps, burpees, climbers) count as cardio, whatever else they work.
    if (ex.primary.includes('cardio') || ex.secondary.includes('cardio')) {
      out.cardio += n;
      continue;
    }
    const muscles = ex.primary.length ? ex.primary : (['abs'] as Muscle[]);
    for (const m of muscles) out[REGION_OF[m]] += n / muscles.length;
  }
  if (total > 0) for (const k of Object.keys(out) as Region[]) out[k] /= total;
  return out;
}

/** What kind of workout this is, from what it trains. */
export function workoutKind(items: WorkoutItem[]): WorkoutKind {
  if (!items.length) return 'fullbody';
  const s = regionShares(items);
  if (s.mobility >= 0.5) {
    // Stretches for the whole body (upper body, trunk and legs) or for one part of it.
    const parts = new Set(items.filter((i) => i.ex.area === 'mobility').flatMap((i) => i.ex.primary.map((m) => BODY_PART[REGION_OF[m]])));
    return parts.size >= 3 ? 'stretch' : 'mobility';
  }
  if (s.cardio >= 0.4) return 'cardio';
  const arms = s.triceps + s.biceps + s.forearms;
  const upper = s.chest + s.back + s.shoulders + arms;
  const lower = s.legs + s.glutes;
  if (upper >= 0.2 && lower >= 0.2) return 'fullbody';
  if (s.core >= 0.5) return 'core';

  const areas: Record<Area, number> = { chest: s.chest, back: s.back, shoulders: s.shoulders, arms, core: s.core, legs: s.legs, glutes: s.glutes };
  // Leg days: nearly every squat, lunge and hinge trains the glutes as well as the legs.
  if (lower >= 0.5 && s.legs >= 0.15 && s.glutes >= 0.15) return 'legs_glutes';
  const ranked = (Object.keys(areas) as Area[]).sort((a, b) => areas[b] - areas[a]);
  const [a, b] = ranked;
  if (areas[b] < 0.2) return a === 'glutes' ? 'glutes' : a;
  const pair = [a, b].sort().join('+');
  if (pair === 'arms+chest') return s.triceps >= arms * 0.7 ? 'chest_triceps' : 'chest_arms';
  if (pair === 'arms+back') return s.biceps + s.forearms >= arms * 0.7 ? 'back_biceps' : 'back_arms';
  return PAIRS[pair] ?? a;
}

/** Display name of a workout kind in gym terms ("Chest & Triceps"…); home uses categoryLabel. */
export const kindLabel = (k: WorkoutKind) => t(`wname.${k}`);

/**
 * Gym split terms that home workouts never use (English and Arabic). Exercise names such as
 * "push-up" and "pull-up" are fine: they name a movement, not a split.
 */
export const GYM_TERMS = /\b(push|pull)\b(?![- ]?ups?\b)|\b(upper|lower|ppl)\b|(^|[\s/·(])(دفع|سحب|علوي|سفلي)($|[\s/·)])/i;

// ─── Home categories ─────────────────────────────────────────────────────────

/** The home categories, one per workout and never combined. Rest is a day without a workout. */
export type HomeCategory = 'chest' | 'back' | 'shoulders' | 'arms' | 'core' | 'legs' | 'glutes' | 'fullbody' | 'cardio' | 'stretch';

/** In the order they are offered. */
export const HOME_CATEGORIES: HomeCategory[] = ['chest', 'back', 'shoulders', 'arms', 'core', 'legs', 'glutes', 'fullbody', 'cardio', 'stretch'];

/**
 * The single category a workout belongs to. Stretching, cardio and full-body work are
 * recognised first; otherwise it is the body area that gets the most work. A chest day with
 * some triceps work is still "Chest".
 */
export function homeCategory(items: WorkoutItem[]): HomeCategory {
  if (!items.length) return 'fullbody';
  const s = regionShares(items);
  if (s.mobility >= 0.5) return 'stretch';
  if (s.cardio >= 0.4) return 'cardio';
  const arms = s.triceps + s.biceps + s.forearms;
  const upper = s.chest + s.back + s.shoulders + arms;
  const lower = s.legs + s.glutes;
  if (upper >= 0.2 && lower >= 0.2) return 'fullbody';
  const areas: [HomeCategory, number][] = [['chest', s.chest], ['back', s.back], ['shoulders', s.shoulders], ['arms', arms], ['core', s.core], ['legs', s.legs], ['glutes', s.glutes]];
  return areas.reduce((best, a) => (a[1] > best[1] ? a : best))[0];
}

/** Display name of a home category ("Chest", "Stretching & Mobility"…). */
export const categoryLabel = (c: HomeCategory) => t(`hcat.${c}`);

export const CATEGORY_COLOR: Record<HomeCategory, AccentColor> = {
  chest: 'orange', back: 'blue', shoulders: 'pink', arms: 'pink', core: 'purple',
  legs: 'lime', glutes: 'lime', fullbody: 'purple', cardio: 'pink', stretch: 'teal',
};

