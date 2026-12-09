/**
 * Workout plan generator. Each program is written as movement slots, and each slot lists
 * exercises best first. A plan is built for one environment (gym or home) by taking, in
 * every slot, the first exercise the user can do there with their equipment and level.
 * At a gym the first choice always fits, so gym plans are the classic programs; at home
 * the same programs adapt to a barbell, dumbbells, bands or just bodyweight.
 */
import { availableIn, suitsLevel, type TrainingPrefs } from '@/domain/compat';
import type { Env, Exercise, HomeGear, Level } from '@/domain/types';
import { t } from '@/i18n';
import { EXERCISES } from './exercises';
import { localizePreset } from './localize';
import { HOME_ROUTINES, SPLIT_PRESETS, type RoutineTemplate, type SplitPreset, type TemplateExercise } from './templates';

interface Slot {
  /** Exercise ids, best first. The first is the classic gym choice. */
  pick: string[];
  sets: number;
  reps: string;
  restSec: number;
}

const s = (pick: string[], sets: number, reps: string, restSec: number): Slot => ({ pick, sets, reps, restSec });

// Movement chains shared by the programs.
const CHEST = ['bench-press', 'db-floor-press', 'band-chest-press', 'push-up', 'knee-push-up'];
const INCLINE = ['incline-db-press', 'decline-push-up', 'db-floor-fly', 'band-fly', 'push-up', 'incline-push-up'];
const PRESS = ['overhead-press', 'db-shoulder-press', 'band-overhead-press', 'pike-push-up'];
const SEATED_PRESS = ['seated-db-press', 'arnold-press', 'band-overhead-press', 'pike-push-up'];
const LATERAL = ['lateral-raise', 'band-lateral-raise', 'db-upright-row', 'pike-push-up', 'wall-handstand-hold'];
const TRICEPS = ['tricep-pushdown', 'band-pushdown', 'db-tricep-kickback', 'diamond-push-up', 'chair-dip'];
const TRICEPS_EXT = ['skull-crusher', 'db-floor-skull-crusher', 'overhead-tricep-extension', 'band-tricep-extension', 'bodyweight-tricep-extension', 'chair-dip'];
const HINGE = ['deadlift', 'db-rdl', 'band-deadlift', 'single-leg-rdl', 'glute-bridge'];
const RDL = ['romanian-deadlift', 'db-rdl', 'band-good-morning', 'single-leg-rdl', 'glute-bridge'];
const VERTICAL_PULL = ['pull-up', 'chin-up', 'band-lat-pulldown', 'inverted-row', 'lat-pulldown'];
const PULLDOWN = ['lat-pulldown', 'pull-up', 'chin-up', 'band-lat-pulldown', 'inverted-row', 'superman'];
const ROW = ['barbell-row', 'db-bent-row', 'band-row', 'inverted-row', 'superman'];
const REAR_DELT = ['face-pull', 'band-face-pull', 'rear-delt-fly', 'band-pull-apart', 'prone-y-raise'];
const CURL = ['barbell-curl', 'db-curl', 'band-curl', 'towel-curl'];
const HAMMER = ['hammer-curl', 'band-curl', 'concentration-curl', 'towel-curl'];
const SQUAT = ['back-squat', 'goblet-squat', 'band-squat', 'bodyweight-squat'];
const SINGLE_LEG = ['bulgarian-split-squat', 'split-squat', 'reverse-lunge'];
const LEG_PRESS = ['leg-press', 'bulgarian-split-squat', 'db-step-up', 'split-squat', 'reverse-lunge'];
const QUADS = ['leg-extension', 'wall-sit', 'step-up', 'sumo-squat'];
const HAMSTRINGS = ['leg-curl', 'nordic-curl', 'single-leg-glute-bridge', 'glute-bridge'];
const CALVES = ['calf-raise', 'single-leg-calf-raise'];
const LUNGE = ['walking-lunge', 'reverse-lunge', 'split-squat'];
const LEG_RAISE = ['hanging-leg-raise', 'lying-leg-raise', 'reverse-crunch'];

interface Program {
  /** Same id as the classic gym preset in templates.ts (names and Arabic come from there). */
  id: string;
  days: number;
  /** Experience level this program suits best. */
  bestFor: Level;
  routines: Record<string, Slot[]>;
}

const PROGRAMS: Program[] = [
  {
    id: 'ppl', days: 6, bestFor: 'Advanced',
    routines: {
      push: [s(CHEST, 4, '5-8', 150), s(PRESS, 3, '6-8', 120), s(INCLINE, 3, '8-12', 90), s(LATERAL, 3, '12-15', 60), s(TRICEPS, 3, '10-12', 60)],
      pull: [s(HINGE, 3, '3-5', 180), s(VERTICAL_PULL, 3, '6-10', 120), s(ROW, 3, '8-10', 90), s(REAR_DELT, 3, '12-15', 60), s(CURL, 3, '8-12', 60)],
      legs: [s(SQUAT, 4, '5-8', 180), s(RDL, 3, '8-10', 120), s(LEG_PRESS, 3, '10-12', 90), s(HAMSTRINGS, 3, '10-12', 60), s(CALVES, 4, '12-15', 60)],
    },
  },
  {
    id: 'ul', days: 4, bestFor: 'Intermediate',
    routines: {
      upper: [s(CHEST, 4, '5-8', 150), s(ROW, 4, '6-10', 120), s(SEATED_PRESS, 3, '8-12', 90), s(PULLDOWN, 3, '10-12', 90), s(HAMMER, 2, '10-12', 60), s(TRICEPS_EXT, 2, '10-12', 60)],
      lower: [s(SQUAT, 4, '5-8', 180), s(RDL, 3, '8-10', 120), s(SINGLE_LEG, 3, '8-10 / leg', 90), s(QUADS, 3, '12-15', 60), s(LEG_RAISE, 3, '10-15', 60)],
    },
  },
  {
    id: 'fb', days: 3, bestFor: 'Beginner',
    routines: {
      fa: [s(SQUAT, 3, '5-8', 150), s(CHEST, 3, '5-8', 150), s(ROW, 3, '8-10', 90), s(['plank'], 3, '45s', 45)],
      fb: [s(HINGE, 3, '3-5', 180), s(PRESS, 3, '6-8', 120), s(PULLDOWN, 3, '10-12', 90), s(LUNGE, 3, '10 / leg', 90)],
    },
  },
];

const BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));

export interface PlanInput {
  env: Env;
  gear: HomeGear[];
  level: Level | null;
}

/** Fill one routine's slots for this environment, never repeating an exercise. */
export function fillSlots(slots: Slot[], input: PlanInput): TemplateExercise[] {
  const used = new Set<string>();
  const out: TemplateExercise[] = [];
  for (const slot of slots) {
    const fits = (e: Exercise | undefined): e is Exercise => !!e && !used.has(e.id) && availableIn(e, input.env, input.gear);
    const candidates = slot.pick.map((id) => BY_ID.get(id));
    // Prefer something at the user's level; fall back to anything they can do.
    const ex = candidates.find((e) => fits(e) && suitsLevel(e, input.level)) ?? candidates.find(fits);
    if (!ex) continue;
    used.add(ex.id);
    const classic = ex.id === slot.pick[0];
    // Beginners recover better from one set less per exercise.
    const sets = input.level === 'Beginner' ? Math.max(2, slot.sets - 1) : slot.sets;
    out.push({
      exerciseId: ex.id,
      sets,
      reps: classic ? slot.reps : ex.recommended.reps,
      restSec: classic ? slot.restSec : ex.recommended.restSec,
    });
  }
  return out;
}

/** The programs for one environment, localised and built from what the user can do. */
export function programsFor(input: PlanInput): SplitPreset[] {
  return PROGRAMS.map((prog) => {
    const base = localizePreset(SPLIT_PRESETS.find((p) => p.id === prog.id)!);
    const home = input.env === 'home';
    return {
      ...base,
      id: home ? `${prog.id}-home` : prog.id,
      name: home ? t('plan.homeName', { name: base.name }) : base.name,
      description: home ? t('plan.homeDesc', { n: prog.days }) : base.description,
      routines: base.routines.map((r) => ({ ...r, exercises: fillSlots(prog.routines[r.key], input) })),
    };
  });
}

/** Which program to suggest first for this experience level. */
export function recommendedProgramId(level: Level | null): string {
  return PROGRAMS.find((p) => p.bestFor === (level ?? 'Intermediate'))!.id;
}

/** Program sets to show: one per environment the user trains in. */
export function programSets(prefs: TrainingPrefs | null): { env: Env; programs: SplitPreset[] }[] {
  const envs: Env[] = !prefs || prefs.place === 'both' ? ['gym', 'home'] : [prefs.place];
  const gear = prefs?.gear ?? [];
  return envs.map((env) => ({ env, programs: programsFor({ env, gear, level: prefs?.level ?? null }) }));
}

/** Ready-made home routines the user has the equipment for. */
export function homeRoutinesFor(gear: HomeGear[] | null): RoutineTemplate[] {
  if (!gear) return HOME_ROUTINES;
  return HOME_ROUTINES.filter((tpl) => tpl.exercises.every((x) => {
    const e = BY_ID.get(x.exerciseId);
    return !!e && availableIn(e, 'home', gear);
  }));
}

/** For tests: the program slot definitions. */
export const PROGRAM_DEFS = PROGRAMS;
