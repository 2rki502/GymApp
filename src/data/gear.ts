import type { Env, Gear } from '@/domain/types';

/**
 * Where each library exercise can be done and what it needs, derived from its
 * equipment list so there is one source of truth. Each listed item maps to the gear
 * it requires (several = any one of them will do). Household items (chair, table,
 * wall, towel, mat, a door anchor) map to nothing: everyone has them.
 */
const ITEM_GEAR: Record<string, Gear[] | null> = {
  Barbell: ['barbell'],
  'Barbell or EZ bar': ['barbell'],
  'EZ bar': ['barbell'],
  // A home barbell setup is taken to include a rack (the "Barbell and weights" option says so).
  'Squat rack': ['barbell'],
  Dumbbell: ['dumbbells'],
  Dumbbells: ['dumbbells'],
  'Dumbbell or kettlebell': ['dumbbells', 'kettlebells'],
  'Dumbbells or kettlebells': ['dumbbells', 'kettlebells'],
  'Dumbbell or machine': ['dumbbells', 'kettlebells', 'machine'],
  Kettlebell: ['kettlebells'],
  'Flat bench': ['bench'],
  'Adjustable bench': ['bench'],
  Bench: ['bench'],
  'Resistance band': ['bands'],
  'Loop band': ['bands'],
  'Pull-up bar': ['pullupBar'],
  'Ab wheel': ['abWheel'],
  'Dip bars': ['dipBars'],
  'Cable machine': ['cable'],
  'Lat bar': ['cable'],
  'V-handle': ['cable'],
  Rope: ['cable'],
  'Rope or bar': ['cable'],
  'Chest press machine': ['machine'],
  'Leg press machine': ['machine'],
  'Leg extension machine': ['machine'],
  'Leg curl machine': ['machine'],
  // Household or nothing at all.
  None: null,
  'None (optional weight)': null,
  Mat: null,
  Pad: null,
  Wall: null,
  Towel: null,
  'Anchor point': null,
  'Sturdy chair': null,
  'Sturdy table': null,
  'Step or sturdy chair': null,
  'Sofa or partner': null,
};

/** Gear only a gym has. */
export const GYM_ONLY_GEAR: ReadonlySet<Gear> = new Set<Gear>(['cable', 'machine']);

/**
 * Exercises built around the home: household props or the floor standing in for a
 * bench. At a gym the proper version is used instead (bench press, cable pushdown…),
 * so these are listed for home only.
 */
export const HOME_ONLY = new Set([
  'chair-dip',
  'towel-curl',
  'inverted-row',
  'bodyweight-tricep-extension',
  'db-floor-press',
  'db-floor-fly',
  'db-floor-skull-crusher',
]);

/**
 * Where the listed equipment overstates what's needed: a bench you can swap for a
 * chair or sofa becomes optional.
 */
const OVERRIDES: Record<string, { requires: Gear[][]; optional?: Gear[] }> = {
  'bulgarian-split-squat': { requires: [['dumbbells']], optional: ['bench'] },
  'db-row': { requires: [['dumbbells']], optional: ['bench'] },
  'seated-db-press': { requires: [['dumbbells']], optional: ['bench'] },
  'hip-thrust': { requires: [['barbell']], optional: ['bench'] },
};

export interface GearInfo {
  envs: Env[];
  requires: Gear[][];
  optional: Gear[];
}

export function gearFor(id: string, equipment: string[]): GearInfo {
  let requires: Gear[][];
  let optional: Gear[] = [];
  const o = OVERRIDES[id];
  if (o) {
    requires = o.requires;
    optional = o.optional ?? [];
  } else {
    requires = [];
    for (const item of equipment) {
      const gear = ITEM_GEAR[item];
      if (gear === undefined) throw new Error(`Unknown equipment "${item}" on ${id}: add it to data/gear.ts`);
      // "Barbell" + "Squat rack" is one requirement, not two.
      if (gear && !requires.some((g) => g.join() === gear.join())) requires.push(gear);
      if (item === 'None (optional weight)') optional.push('dumbbells', 'kettlebells', 'plates');
      if (item === 'Mat') optional.push('mat');
    }
  }
  // Possible at home when every requirement can be met by something you can own.
  const homeOk = requires.every((group) => group.some((g) => !GYM_ONLY_GEAR.has(g)));
  const envs: Env[] = [];
  if (!HOME_ONLY.has(id)) envs.push('gym');
  if (homeOk) envs.push('home');
  return { envs, requires, optional };
}
