/**
 * Workout plan generator. Each program is written as movement slots, and each slot lists
 * exercises best first. A plan is built for one environment by taking, in every slot, an
 * exercise the user can do there with their equipment and level.
 *
 * Gym and home have their own programs and their own language. Gym programs are the classic
 * splits (Push / Pull / Legs, Upper / Lower, Full Body, a body-part split) with their usual
 * names. Home training is organised by single categories (Chest, Back, Shoulders, Arms, Core,
 * Legs, Glutes, Full Body, Cardio, Stretching & Mobility): one workout per category, built from
 * the user's equipment, and home programs are weeks made of those days.
 */
import { availableIn, suitsLevel, wantsBodyweight, type TrainingPrefs } from '@/domain/compat';
import { bestProgram, focusReps, focusRest, trainingFocus, type Goals, type TrainingFocus } from '@/domain/goals';
import type { Env, Exercise, HomeGear, Level } from '@/domain/types';
import { categoryLabel, CATEGORY_COLOR, HOME_CATEGORIES, homeCategory, workoutKind, type HomeCategory, type WorkoutKind } from '@/domain/workoutNames';
import { t, type Key } from '@/i18n';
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
const FLY = ['db-fly', 'cable-crossover', 'db-floor-fly', 'band-fly', 'wide-push-up'];
const GLUTES = ['hip-thrust', 'db-glute-bridge', 'band-glute-bridge', 'single-leg-glute-bridge', 'glute-bridge'];
const SWING = ['kettlebell-swing', 'db-rdl', 'band-deadlift', 'single-leg-rdl', 'glute-bridge'];
const ARMS_CURL = ['db-curl', 'band-curl', 'concentration-curl', 'towel-curl'];
const CABLE_ROW = ['seated-cable-row', 'db-row', 'band-row', 'inverted-row', 'superman'];
const PLANK = ['plank', 'dead-bug', 'side-plank'];
/** Conditioning finishers for fitness and fat-loss goals, gentlest last. */
const CONDITIONING = ['kettlebell-swing', 'burpee', 'mountain-climber', 'jump-squat', 'high-knees', 'jumping-jack'];

interface Program {
  /** Gym programs share their id with the classic preset in templates.ts (names and Arabic come from there). */
  id: string;
  days: number;
  /** Experience level this program suits best. */
  bestFor: Level;
  routines: Record<string, Slot[]>;
}

/** Gym programs: classic splits with their usual training terms. */
const GYM_PROGRAMS: Program[] = [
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
  {
    id: 'bps', days: 4, bestFor: 'Intermediate',
    routines: {
      ct: [s(CHEST, 4, '6-8', 150), s(INCLINE, 3, '8-12', 90), s(FLY, 3, '12-15', 60), s(TRICEPS, 3, '10-12', 60), s(TRICEPS_EXT, 3, '10-12', 60)],
      bb: [s(VERTICAL_PULL, 3, '6-10', 120), s(ROW, 4, '8-10', 90), s(CABLE_ROW, 3, '10-12', 75), s(CURL, 3, '8-12', 60), s(HAMMER, 3, '10-12', 60)],
      lg: [s(SQUAT, 4, '5-8', 180), s(RDL, 3, '8-10', 120), s(LEG_PRESS, 3, '10-12', 90), s(HAMSTRINGS, 3, '10-12', 60), s(CALVES, 4, '12-15', 60)],
      sa: [s(PRESS, 4, '6-8', 120), s(LATERAL, 3, '12-15', 60), s(REAR_DELT, 3, '12-15', 60), s(ARMS_CURL, 3, '10-12', 60), s(TRICEPS_EXT, 3, '10-12', 60)],
    },
  },
];

/** One workout per home category: never a combination of two. Each is mostly its own muscle group. */
const STRETCH = ['cat-cow', 'childs-pose', 'cobra-stretch', 'hip-flexor-stretch', 'standing-quad-stretch', 'seated-hamstring-stretch', 'chest-opener-stretch'];
const CHEST_PRESS = ['db-floor-press', 'band-chest-press', 'wide-push-up', 'push-up', 'incline-push-up'];
const BACK_EXT = ['superman', 'bird-dog', 'prone-y-raise'];
const SHOULDER_ACCESSORY = ['front-raise', 'band-overhead-press', 'elevated-pike-push-up', 'wall-handstand-hold', 'pike-push-up'];
const CURL_2 = ['concentration-curl', 'band-curl', 'chin-up', 'towel-curl'];
const TRICEPS_2 = ['db-tricep-kickback', 'band-pushdown', 'diamond-push-up', 'chair-dip'];
const CRUNCH = ['bicycle-crunch', 'crunch', 'reverse-crunch'];
const OBLIQUES = ['db-woodchop', 'band-pallof-press', 'russian-twist', 'side-plank'];
const HOLD = ['hollow-hold', 'dead-bug', 'bird-dog'];
const KICKBACK = ['band-kickback', 'donkey-kick'];
const ABDUCTION = ['band-lateral-walk', 'curtsy-lunge', 'lateral-lunge'];
const BRIDGE = ['single-leg-glute-bridge', 'band-glute-bridge', 'glute-bridge'];

const HOME_CATEGORY_SLOTS: Record<HomeCategory, Slot[]> = {
  chest: [s(CHEST, 4, '6-10', 120), s(INCLINE, 3, '8-12', 90), s(FLY, 3, '12-15', 60), s(CHEST_PRESS, 3, '10-15', 60), s(TRICEPS, 2, '10-12', 60)],
  back: [s(VERTICAL_PULL, 3, '6-10', 120), s(ROW, 4, '8-10', 90), s(PULLDOWN, 3, '10-12', 90), s(BACK_EXT, 3, '12-15', 45), s(CURL, 2, '10-12', 60)],
  shoulders: [s(PRESS, 4, '8-10', 90), s(LATERAL, 3, '12-15', 60), s(REAR_DELT, 3, '12-15', 60), s(SHOULDER_ACCESSORY, 3, '10-12', 60)],
  arms: [s(CURL, 3, '8-12', 60), s(TRICEPS, 3, '10-12', 60), s(HAMMER, 3, '10-12', 60), s(TRICEPS_EXT, 3, '10-12', 60), s(CURL_2, 2, '10-12', 45), s(TRICEPS_2, 2, '10-15', 45)],
  core: [s(PLANK, 3, '30-45s', 45), s(LEG_RAISE, 3, '10-15', 45), s(CRUNCH, 3, '15-20', 45), s(OBLIQUES, 3, '10-15 / side', 45), s(HOLD, 3, '20-30s', 45)],
  legs: [s(SQUAT, 4, '6-10', 150), s(RDL, 3, '8-10', 120), s(SINGLE_LEG, 3, '8-10 / leg', 90), s(QUADS, 3, '12-15', 60), s(HAMSTRINGS, 3, '8-12', 60), s(CALVES, 3, '12-15', 45)],
  glutes: [s(GLUTES, 4, '10-15', 75), s(KICKBACK, 3, '12-15 / leg', 45), s(ABDUCTION, 3, '10-12 / side', 45), s(BRIDGE, 3, '10-15', 45), s(SWING, 3, '10-15', 75)],
  fullbody: [s(SQUAT, 3, '8-12', 90), s(CHEST, 3, '8-12', 90), s(ROW, 3, '8-12', 90), s(HINGE, 3, '8-10', 120), s(PRESS, 2, '8-12', 75), s(PLANK, 3, '30-45s', 45)],
  cardio: [s(['jumping-jack', 'star-jump'], 3, '45s', 20), s(['high-knees', 'butt-kick'], 3, '30s', 20), s(['burpee', 'squat-thrust'], 3, '8-12', 30), s(['mountain-climber', 'bear-crawl'], 3, '30s', 20), s(['jump-squat', 'skater-jump', 'squat-thrust'], 3, '10-15', 30), s(['shadow-boxing', 'jumping-jack'], 3, '45s', 20)],
  stretch: STRETCH.map((id) => s([id], 2, id === 'hip-flexor-stretch' || id === 'standing-quad-stretch' ? '30s / side' : '30-45s', 15)),
};

interface HomeProgram {
  id: string;
  /** The gym program it stands in for when recommending by experience level. */
  tier: 'ppl' | 'ul' | 'fb';
  bestFor: Level;
  name: Key;
  description: Key;
  /** Monday … Sunday → a home category or null for rest. The same muscles never train two days running. */
  week: (HomeCategory | null)[];
}

/** Home programs: a single category per day, built from the category workouts above. */
const HOME_PROGRAMS: HomeProgram[] = [
  { id: 'fb-home', tier: 'fb', bestFor: 'Beginner', name: 'hplan.fb', description: 'hplan.fbDesc', week: ['fullbody', null, 'fullbody', null, 'fullbody', null, null] },
  { id: 'ul-home', tier: 'ul', bestFor: 'Intermediate', name: 'hplan.split4', description: 'hplan.split4Desc', week: ['chest', 'back', null, 'legs', 'shoulders', null, null] },
  { id: 'ppl-home', tier: 'ppl', bestFor: 'Advanced', name: 'hplan.split6', description: 'hplan.split6Desc', week: ['chest', 'back', 'legs', 'shoulders', 'arms', 'glutes', null] },
];

const BY_ID = new Map(EXERCISES.map((e) => [e.id, e]));

export interface PlanInput {
  env: Env;
  gear: HomeGear[];
  level: Level | null;
  /** Primary and secondary goals: they shape reps, sets, rest and cardio. */
  goals?: Goals | null;
  /** Age in years, when known. */
  age?: number | null;
}

/** The kind of training an exercise is at home: what it is loaded with. */
const styleOf = (e: Exercise) => (e.homeGroup === 'noequipment' ? 'bodyweight' : e.homeGroup ?? 'bodyweight');

/**
 * Pick the exercise for one slot. At a gym that is the first choice that fits (the classic
 * program). At home the routine mixes the user's equipment instead of leaning on one kind:
 * each candidate's place in the list counts, plus a penalty for every exercise of the same
 * kind already in the routine. Bodyweight exercises join the mix when the user trains with
 * bodyweight (or has no equipment); otherwise they remain the fallback.
 */
function pickFor(slot: Slot, input: PlanInput, used: Set<string>, styles: Map<string, number>): Exercise | undefined {
  const fits = (e: Exercise | undefined): e is Exercise => !!e && !used.has(e.id) && availableIn(e, input.env, input.gear);
  const candidates = slot.pick.map((id) => BY_ID.get(id));
  // Prefer something at the user's level; fall back to anything they can do.
  let pool = candidates.filter((e): e is Exercise => fits(e) && suitsLevel(e, input.level));
  if (!pool.length) pool = candidates.filter(fits);
  if (input.env === 'gym' || pool.length < 2) return pool[0];
  const bodyweightMix = wantsBodyweight(input.gear);
  const score = (e: Exercise) => {
    const style = styleOf(e);
    return slot.pick.indexOf(e.id) + 2 * (styles.get(style) ?? 0) + (style === 'bodyweight' && !bodyweightMix ? 3 : 0);
  };
  return pool.reduce((best, e) => (score(e) < score(best) ? e : best));
}

/** Fill one routine's slots for this environment, never repeating an exercise. */
export function fillSlots(slots: Slot[], input: PlanInput, focus: TrainingFocus = trainingFocus(input.goals, input.age)): TemplateExercise[] {
  const used = new Set<string>();
  const styles = new Map<string, number>();
  const out: TemplateExercise[] = [];
  for (const slot of slots) {
    const ex = pickFor(slot, input, used, styles);
    if (!ex) continue;
    used.add(ex.id);
    styles.set(styleOf(ex), (styles.get(styleOf(ex)) ?? 0) + 1);
    const classic = ex.id === slot.pick[0];
    // Beginners recover better from one set less per exercise; goals can add or remove one too.
    const base = slot.sets + focus.setsDelta - (input.level === 'Beginner' ? 1 : 0);
    out.push({
      exerciseId: ex.id,
      sets: Math.max(2, Math.min(slot.sets, base)),
      reps: focusReps(classic ? slot.reps : ex.recommended.reps, focus),
      restSec: focusRest(classic ? slot.restSec : ex.recommended.restSec, focus),
    });
  }
  return out;
}

/**
 * A conditioning finisher for fitness and fat-loss goals. Routines start at different points
 * of the list so a week doesn't repeat the same finisher every day.
 */
function finisher(input: PlanInput, index: number, used: TemplateExercise[]): TemplateExercise | null {
  const fits = CONDITIONING.map((id) => BY_ID.get(id)!).filter(
    (e) => availableIn(e, input.env, input.gear) && suitsLevel(e, input.level) && !used.some((u) => u.exerciseId === e.id),
  );
  if (!fits.length) return null;
  const ex = fits[index % fits.length];
  const timed = ex.kind === 'time';
  return { exerciseId: ex.id, sets: input.level === 'Beginner' ? 2 : 3, reps: timed ? '30-45s' : '12-15', restSec: 30 };
}

/** Add a conditioning finisher to the routines the goals ask for. */
function withFinisher(exercises: TemplateExercise[], input: PlanInput, focus: TrainingFocus, i: number): TemplateExercise[] {
  const cardio = focus.cardio === 'every' || (focus.cardio === 'alternate' && i % 2 === 0) ? finisher(input, i, exercises) : null;
  return cardio ? [...exercises, cardio] : exercises;
}

const itemsOf = (exercises: TemplateExercise[]) =>
  exercises.flatMap((x) => {
    const ex = BY_ID.get(x.exerciseId);
    return ex ? [{ ex, sets: x.sets }] : [];
  });

/** What a routine trains, in gym terms (pairs such as Chest & Triceps). */
export const routineKind = (exercises: TemplateExercise[]): WorkoutKind => workoutKind(itemsOf(exercises));

/** The single home category of a routine (Chest, Back, Core…). */
export const routineCategory = (exercises: TemplateExercise[]): HomeCategory => homeCategory(itemsOf(exercises));

/** Gym programs: the classic splits, localised, with exercises the user can do. */
function gymPrograms(input: PlanInput, focus: TrainingFocus): SplitPreset[] {
  return GYM_PROGRAMS.map((prog) => {
    const base = localizePreset(SPLIT_PRESETS.find((p) => p.id === prog.id)!);
    return {
      ...base,
      routines: base.routines.map((r, i) => ({ ...r, exercises: withFinisher(fillSlots(prog.routines[r.key], input, focus), input, focus, i) })),
    };
  });
}

/** Categories that never get a conditioning finisher (they are conditioning or recovery already). */
const NO_FINISHER: ReadonlySet<HomeCategory> = new Set<HomeCategory>(['cardio', 'stretch']);

/**
 * The home workout for each category, built from what the user can do. Every one is named with
 * its single category ("Chest", "Glutes", "Stretching & Mobility"), which matches its exercises.
 */
export function homeCategoryRoutines(input: PlanInput, focus: TrainingFocus = trainingFocus(input.goals, input.age)): SplitPreset['routines'] {
  return HOME_CATEGORIES.map((cat, i) => {
    const main = fillSlots(HOME_CATEGORY_SLOTS[cat], input, focus);
    const exercises = NO_FINISHER.has(cat) ? main : withFinisher(main, input, focus, i);
    return { key: cat, name: categoryLabel(cat), color: CATEGORY_COLOR[cat], exercises };
  });
}

/** Home programs: weeks made of single-category days. */
function homePrograms(input: PlanInput, focus: TrainingFocus): SplitPreset[] {
  const all = homeCategoryRoutines(input, focus);
  return HOME_PROGRAMS.map((prog) => {
    const used = new Set(prog.week.filter(Boolean));
    return {
      id: prog.id,
      name: t(prog.name),
      description: t(prog.description),
      routines: all.filter((r) => used.has(r.key as HomeCategory)),
      days: prog.week,
    };
  });
}

/** The programs for one environment, localised and built from what the user can do. */
export function programsFor(input: PlanInput): SplitPreset[] {
  const focus = trainingFocus(input.goals, input.age);
  return input.env === 'home' ? homePrograms(input, focus) : gymPrograms(input, focus);
}

/** The gym program a home program stands in for (for recommending by level and goals). */
export const programTier = (id: string): string => HOME_PROGRAMS.find((p) => p.id === id)?.tier ?? id;

/** Which program to suggest first for this experience level and these goals. */
export function recommendedProgramId(level: Level | null, goals: Goals | null = null): string {
  return bestProgram(level, goals);
}

/** Program sets to show: one per environment the user trains in. */
export function programSets(prefs: TrainingPrefs | null): { env: Env; programs: SplitPreset[] }[] {
  const envs: Env[] = !prefs || prefs.place === 'both' ? ['gym', 'home'] : [prefs.place];
  const gear = prefs?.gear ?? [];
  return envs.map((env) => ({ env, programs: programsFor({ env, gear, level: prefs?.level ?? null, goals: prefs?.goals, age: prefs?.age }) }));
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
export const PROGRAM_DEFS = GYM_PROGRAMS;
export const HOME_PROGRAM_DEFS = HOME_PROGRAMS;
