import { useState } from 'react';
import { HOME_GEAR, LEVELS, missingAtHome, PLACES, swapInRoutine, toggleGear, type TrainingPrefs } from '@/domain/compat';
import type { Exercise, FitnessGoal, Gear, HomeGear, Level, WorkoutPlace } from '@/domain/types';
import { ChoiceList, GOAL_ICON, GoalPicker, MinorNote, SecondaryGoalPicker } from '@/features/nutrition/parts';
import { ageFromBirthYear } from '@/domain/nutrition';
import { fitSecondary } from '@/domain/goals';
import { ExerciseThumb } from '@/features/library/figure/Figure';
import { joinList, t } from '@/i18n';
import { navigate } from '@/lib/router';
import { conflictsNow, useRoutineConflicts, useTrainingPrefs } from '@/store/selectors';
import { useData } from '@/store/useData';
import { useUI } from '@/store/useUI';
import { EmptyState } from '@/ui/controls';
import { confirm, toast } from '@/ui/dialogs';
import { Icon, type IconName } from '@/ui/Icon';
import { Sheet } from '@/ui/Sheet';
import './prefs.css';

// ─── Labels ──────────────────────────────────────────────────────────────────

export const PLACE_ICON: Record<WorkoutPlace, IconName> = { gym: 'dumbbell', home: 'home', both: 'swap' };
const GEAR_ICON: Record<HomeGear, IconName> = {
  none: 'user', dumbbells: 'dumbbell', bench: 'bench', bands: 'band', pullupBar: 'pullupBar', kettlebells: 'kettlebell', barbell: 'barbell', plates: 'plate', mat: 'mat', other: 'more',
};
const LEVEL_ICON: Record<Level, IconName> = { Beginner: 'target', Intermediate: 'chart', Advanced: 'trophy' };

export const placeLabel = (p: WorkoutPlace) => t(`place.${p}`);
export const gearLabel = (g: HomeGear) => t(`gear.${g}`);
export const levelName = (l: Level) => t(`level.${l}`);

/** "Dumbbells, Resistance bands +2" for compact rows. Nothing selected = bodyweight only. */
export function gearSummary(gear: HomeGear[], max = 2): string {
  if (!gear.length || (gear.length === 1 && gear[0] === 'none')) return t('gear.bodyweightOnly');
  const names = gear.map(gearLabel);
  return names.length > max ? `${joinList(names.slice(0, max))} +${names.length - max}` : joinList(names);
}

/** Why an exercise doesn't fit: "Needs a pull-up bar", "Gym only", "Designed for home". */
export function whyNot(ex: Exercise, prefs: TrainingPrefs): string {
  if (prefs.place === 'gym') return t('compat.homeOnly');
  const missing = missingAtHome(ex, prefs.gear);
  if (!ex.envs?.includes('home') || missing.some((g) => g.every((x) => x === 'cable' || x === 'machine'))) return t('compat.gymOnly');
  return t('compat.needs', { gear: missing.map((g) => g.map((x) => t(`gearReq.${x as Gear}`)).join(t('compat.or'))).join(t('compat.and')) });
}

// ─── Pickers (onboarding and Settings) ──────────────────────────────────────

export function PlacePicker({ value, onChange }: { value: WorkoutPlace | null; onChange: (v: WorkoutPlace) => void }) {
  return (
    <ChoiceList
      label={t('ob.placeTitle')}
      value={value}
      onChange={onChange}
      options={PLACES.map((p) => ({ value: p, icon: PLACE_ICON[p], title: t(`place.${p}Title`), text: t(`place.${p}Sub`) }))}
    />
  );
}

export function LevelPicker({ value, onChange }: { value: Level | null; onChange: (v: Level) => void }) {
  return (
    <ChoiceList
      label={t('ob.levelTitle')}
      value={value}
      onChange={onChange}
      options={LEVELS.map((l) => ({ value: l, icon: LEVEL_ICON[l], title: levelName(l), text: t(`levelSub.${l}`) }))}
    />
  );
}

/**
 * Independent multi-select cards: any combination works, including bodyweight with
 * equipment. Selecting one option never clears another.
 */
export function GearPicker({ value, onChange, showCount }: { value: HomeGear[]; onChange: (v: HomeGear[]) => void; showCount?: boolean }) {
  return (
    <>
      {showCount && (
        <p className={`gear-count ${value.length ? '' : 'is-empty'}`} aria-live="polite">
          {value.length ? t('ob.gearCount', { n: value.length }) : t('ob.gearNone')}
        </p>
      )}
      <div className="gear-grid" role="group" aria-label={t('ob.gearTitle')}>
        {HOME_GEAR.map((g) => {
          const on = value.includes(g);
          const sub = g === 'none' || g === 'barbell' || g === 'plates' || g === 'other' ? t(`gear.${g}Sub`) : null;
          return (
            <button
              key={g}
              type="button"
              role="checkbox"
              aria-checked={on}
              className={`gear-tile ${on ? 'is-on' : ''} ${g === 'none' || g === 'other' ? 'is-wide' : ''}`}
              onClick={() => onChange(toggleGear(value, g))}
            >
              <span className="gear-icon">
                <Icon name={GEAR_ICON[g]} size={20} stroke={2.1} />
              </span>
              <span className="gear-main">
                <strong>{gearLabel(g)}</strong>
                {sub && <span>{sub}</span>}
              </span>
              <span className="gear-check">{on && <Icon name="check" size={12} stroke={3.4} />}</span>
            </button>
          );
        })}
      </div>
    </>
  );
}

// ─── Settings sheets ────────────────────────────────────────────────────────

/** After a change: refresh happens by itself (everything reads the store); flag routines that no longer fit. */
async function afterChange() {
  toast(t('prefs.updated'), 'success');
  const conflicts = conflictsNow();
  if (!conflicts.length) return;
  const n = conflicts.reduce((s, c) => s + c.items.length, 0);
  const ok = await confirm({
    title: t('prefs.conflictTitle'),
    message: t('prefs.conflictMsg', { n, names: joinList(conflicts.map((c) => c.routine.name)) }),
    confirmLabel: t('prefs.review'),
    cancelLabel: t('prefs.later'),
  });
  if (ok) useUI.getState().set({ conflictsOpen: true });
}

/** Where you train / home equipment / experience, editable any time. Mounted once in App. */
export function PrefsSheets() {
  const which = useUI((s) => s.prefsSheet);
  const set = useUI((s) => s.set);
  const settings = useData((s) => s.settings);
  const update = useData((s) => s.updateSettings);
  const [gear, setGear] = useState<HomeGear[]>(settings.homeGear);
  const [lastOpen, setLastOpen] = useState(which);
  // Start the equipment draft from what's saved every time the sheet opens.
  if (which !== lastOpen) {
    setLastOpen(which);
    if (which === 'gear') setGear(settings.homeGear);
  }
  const close = () => set({ prefsSheet: null });

  const pickPlace = (place: WorkoutPlace) => {
    if (place === settings.workoutPlace) return close();
    update({ workoutPlace: place });
    // Training at home for the first time: ask what's there before checking routines.
    if (place !== 'gym' && !settings.homeGear.length) return set({ prefsSheet: 'gear' });
    close();
    void afterChange();
  };
  // An empty selection is valid: it means bodyweight only.
  const saveGear = () => {
    update({ homeGear: gear });
    close();
    void afterChange();
  };

  return (
    <>
      <Sheet
        open={which === 'place'}
        onClose={close}
        title={t('prefs.place')}
        right={<button className="nav-btn is-strong" onClick={close}>{t('common.done')}</button>}
      >
        <p className="muted prefs-hint">{t('prefs.placeHint')}</p>
        <PlacePicker value={settings.workoutPlace} onChange={pickPlace} />
      </Sheet>
      <Sheet
        open={which === 'gear'}
        onClose={close}
        title={t('prefs.gear')}
        left={<button className="nav-btn" onClick={close}>{t('common.cancel')}</button>}
        right={<button className="nav-btn is-strong" onClick={saveGear}>{t('common.save')}</button>}
      >
        <p className="muted prefs-hint">{t('ob.gearSub')}</p>
        <GearPicker value={gear} onChange={setGear} showCount />
      </Sheet>
      <Sheet
        open={which === 'level'}
        onClose={close}
        title={t('prefs.level')}
        right={<button className="nav-btn is-strong" onClick={close}>{t('common.done')}</button>}
      >
        <p className="muted prefs-hint">{t('ob.levelSub')}</p>
        <LevelPicker
          value={settings.experience}
          onChange={(experience) => {
            update({ experience });
            close();
            toast(t('prefs.updated'), 'success');
          }}
        />
      </Sheet>
      <GoalSheets which={which} close={close} />
      <ConflictsSheet />
    </>
  );
}

/** Change goals: they live in the nutrition profile, so calories follow straight away. */
export function setGoals(primary: FitnessGoal, secondary: FitnessGoal | null) {
  const { nutrition, saveNutrition } = useData.getState();
  if (!nutrition) return;
  const { updatedAt: _u, ...profile } = nutrition;
  const kept = fitSecondary(primary, secondary);
  saveNutrition({ ...profile, goal: primary, secondaryGoal: kept });
  if (secondary && !kept) toast(t('goals.cleared', { goal: t(`goal.${secondary}`) }));
  else toast(t('goals.updated'), 'success');
}

/** Primary and secondary goal sheets (Settings → Fitness Goals). */
function GoalSheets({ which, close }: { which: string | null; close: () => void }) {
  const nutrition = useData((s) => s.nutrition);
  if (!nutrition) return null;
  const primary = nutrition.goal;
  const secondary = fitSecondary(primary, nutrition.secondaryGoal);
  const age = ageFromBirthYear(nutrition.birthYear);
  const done = <button className="nav-btn is-strong" onClick={close}>{t('common.done')}</button>;
  return (
    <>
      <Sheet open={which === 'goal'} onClose={close} title={t('goals.primary')} right={done}>
        <p className="muted prefs-hint">{t('goals.primaryHint')}</p>
        <GoalPicker
          value={primary}
          onChange={(g) => {
            if (g !== primary) setGoals(g, secondary);
            close();
          }}
        />
        <MinorNote age={age} />
      </Sheet>
      <Sheet open={which === 'goal2'} onClose={close} title={t('goals.secondary')} right={done}>
        <p className="muted prefs-hint">{t('goals.secondaryHint', { goal: t(`goal.${primary}`) })}</p>
        <div className="goal-primary">
          <span className="choice-icon">
            <Icon name={GOAL_ICON[primary]} size={17} stroke={2.4} />
          </span>
          <span>
            <small>{t('goals.primary')}</small>
            <strong>{t(`goal.${primary}`)}</strong>
          </span>
        </div>
        <SecondaryGoalPicker
          primary={primary}
          value={secondary}
          onChange={(g) => {
            if (g !== secondary) setGoals(primary, g);
            close();
          }}
        />
      </Sheet>
    </>
  );
}

/** Routine exercises that don't fit: offer swaps, change nothing on its own. */
function ConflictsSheet() {
  const open = useUI((s) => s.conflictsOpen);
  const set = useUI((s) => s.set);
  const conflicts = useRoutineConflicts();
  const prefs = useTrainingPrefs();
  const saveRoutine = useData((s) => s.saveRoutine);
  const close = () => set({ conflictsOpen: false });

  return (
    <Sheet
      open={open}
      onClose={close}
      full
      title={t('prefs.reviewTitle')}
      right={<button className="nav-btn is-strong" onClick={close}>{t('common.done')}</button>}
    >
      {conflicts.length === 0 || !prefs ? (
        <EmptyState icon="check" title={t('prefs.allFit')} text={t('prefs.allFitText')} />
      ) : (
        <>
          <p className="muted prefs-hint">{t('prefs.reviewHint', { place: placeLabel(prefs.place) })}</p>
          {conflicts.map(({ routine, items }) => (
            <section key={routine.id} className="conflict-group">
              <h3 className={`conflict-routine color-${routine.color}`}>
                <i aria-hidden="true" />
                {routine.name}
              </h3>
              {items.map(({ item, exercise, swaps }) => (
                <div key={item.id} className="conflict-item">
                  <div className="conflict-head">
                    <span className="ex-thumb ex-thumb-sm">
                      <ExerciseThumb anim={exercise.anim} video={exercise.video} />
                    </span>
                    <span className="conflict-main">
                      <strong>{exercise.name}</strong>
                      <span className="conflict-why">
                        <Icon name="warning" size={13} /> {whyNot(exercise, prefs)}
                      </span>
                    </span>
                  </div>
                  {swaps.length > 0 ? (
                    <div className="conflict-swaps" role="group" aria-label={t('prefs.swapFor', { name: exercise.name })}>
                      {swaps.map((s) => (
                        <button
                          key={s.id}
                          className="swap-chip"
                          onClick={() => {
                            saveRoutine(swapInRoutine(routine, item.id, s, exercise));
                            toast(t('prefs.swapped', { from: exercise.name, to: s.name }), 'success');
                          }}
                        >
                          <Icon name="swap" size={14} /> {s.name}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="faint conflict-none">{t('prefs.noSwap')}</p>
                  )}
                </div>
              ))}
            </section>
          ))}
          <button
            className="btn btn-block"
            onClick={() => {
              close();
              navigate('/workouts');
            }}
          >
            {t('prefs.openRoutines')}
          </button>
        </>
      )}
    </Sheet>
  );
}
