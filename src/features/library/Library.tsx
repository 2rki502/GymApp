import { useMemo, useState } from 'react';
import { EXERCISES, GYM_GROUPS, HOME_GROUP_LIST } from '@/data/exercises';
import { groupLabel, levelLabel, localizeExercise, localizeTemplate, muscleLabel } from '@/data/localize';
import { homeRoutinesFor, routineCategory } from '@/data/plans';
import { categoryLabel, HOME_CATEGORIES, type HomeCategory } from '@/domain/workoutNames';
import { availableIn, envsOf } from '@/domain/compat';
import type { Env, Exercise, ExerciseGroup, GymGroup, Level } from '@/domain/types';
import { matchesQuery } from '@/features/exercises/ExercisePicker';
import { gearSummary, PLACE_ICON } from '@/features/prefs/Prefs';
import { t } from '@/i18n';
import { navigate } from '@/lib/router';
import { useTrainingPrefs } from '@/store/selectors';
import { useData } from '@/store/useData';
import { useUI } from '@/store/useUI';
import { Chips, EmptyState, Segmented } from '@/ui/controls';
import { Icon } from '@/ui/Icon';
import { Screen } from '@/ui/Screen';
import type { RoutineTemplate } from '@/data/templates';
import { ExerciseThumb } from './figure/Figure';
import './library.css';

type GroupFilter = 'all' | 'routines' | 'custom' | ExerciseGroup;
type AreaFilter = 'all' | GymGroup;

export const LEVELS: Level[] = ['Beginner', 'Intermediate', 'Advanced'];
const levelRank = (l?: Level) => (l ? LEVELS.indexOf(l) : LEVELS.length);
const byLevel = <T extends { level?: Level }>(items: T[]) => [...items].sort((a, b) => levelRank(a.level) - levelRank(b.level));

/**
 * The exercise library, shaped by where the user trains: Gym, Home, or both as two
 * sections. Gym lists everything you can do at a gym (bodyweight and free weights too);
 * Home lists what fits the user's home equipment. Each exercise appears once per section.
 */
export function LibraryScreen() {
  const prefs = useTrainingPrefs();
  const sections = envsOf(prefs?.place ?? 'both');
  const stored = useUI((s) => s.librarySection);
  const section: Env = sections.includes(stored) ? stored : sections[0];
  const setUI = useUI((s) => s.set);
  const custom = useData((s) => s.customExercises);
  const [group, setGroup] = useState<GroupFilter>('all');
  const [area, setArea] = useState<AreaFilter>('all');
  const [cat, setCat] = useState<HomeCategory | 'all'>('all');
  const [q, setQ] = useState('');
  const home = section === 'home';
  // No preferences yet: Home shows everything you could do at home.
  const gear = prefs ? prefs.gear : null;

  const pool = useMemo(() => {
    const lib = EXERCISES.map(localizeExercise).filter((e) =>
      home ? !!e.homeGroup && (!gear || availableIn(e, 'home', gear)) : availableIn(e, 'gym', []),
    );
    return [...lib, ...custom];
  }, [home, gear, custom]);

  const groups: ExerciseGroup[] = home
    ? HOME_GROUP_LIST.filter((g) => pool.some((e) => e.homeGroup === g))
    : GYM_GROUPS.filter((g) => pool.some((e) => e.area === g));
  const routines = useMemo(() => byLevel(homeRoutinesFor(gear)).map(localizeTemplate), [gear]);
  // Home routines by single category (Chest, Back, Core…): only categories that have a routine are offered.
  const categoryOf = useMemo(() => new Map(routines.map((r) => [r.id, routineCategory(r.exercises)])), [routines]);
  const catOptions = [
    { value: 'all' as const, label: t('lib.anyCategory') },
    ...HOME_CATEGORIES.filter((c) => routines.some((r) => categoryOf.get(r.id) === c)).map((c) => ({ value: c, label: categoryLabel(c) })),
  ];
  const chipOptions = [
    { value: 'all' as GroupFilter, label: t('lib.all') },
    ...(home && routines.length ? [{ value: 'routines' as GroupFilter, label: t('lib.routines') }] : []),
    ...groups.map((g) => ({ value: g as GroupFilter, label: groupLabel(g) })),
    ...(custom.length ? [{ value: 'custom' as GroupFilter, label: t('lib.mine') }] : []),
  ];
  // Home is organised by equipment first; this second row narrows it to a body area.
  const areaOptions = [{ value: 'all' as AreaFilter, label: t('lib.anyMuscle') }, ...GYM_GROUPS.map((g) => ({ value: g as AreaFilter, label: groupLabel(g) }))];

  const inGroup = (e: Exercise, g: GroupFilter) =>
    g === 'all' ? true : g === 'custom' ? !!e.custom : home ? e.homeGroup === g : e.area === g && !e.custom;
  const list = useMemo(
    () =>
      pool
        .filter((e) => inGroup(e, group))
        .filter((e) => (home && area !== 'all' ? e.area === area : true))
        .filter((e) => matchesQuery(e, q)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [pool, home, group, area, q],
  );

  const showRoutines = home && routines.length > 0 && (group === 'all' || group === 'routines') && !q && area === 'all';
  const sectionsList = useMemo(() => {
    const keys: GroupFilter[] = [...(home ? HOME_GROUP_LIST : GYM_GROUPS), 'custom'];
    return keys.map((g) => ({ g, items: byLevel(list.filter((e) => inGroup(e, g))) })).filter((x) => x.items.length);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list, home]);
  const switchTo = (v: Env) => {
    setUI({ librarySection: v });
    setGroup('all');
    setArea('all');
    setCat('all');
  };

  return (
    <Screen
      title={t('lib.title')}
      large
      header={
        <div className="lib-head">
          {sections.length > 1 && (
            <Segmented
              value={section}
              onChange={switchTo}
              options={[
                { value: 'gym', label: t('lib.gym') },
                { value: 'home', label: t('lib.home') },
              ]}
            />
          )}
          <div className="search">
            <Icon name="search" size={18} />
            <input type="search" placeholder={t('lib.search')} value={q} onChange={(e) => setQ(e.target.value)} enterKeyHint="search" />
          </div>
          {prefs && (
            <button className="env-line" onClick={() => setUI({ prefsSheet: home ? 'gear' : 'place' })}>
              <Icon name={PLACE_ICON[section]} size={16} stroke={2.2} />
              <span>
                <strong>{home ? t('lib.home') : t('lib.gym')}</strong> · {home ? gearSummary(prefs.gear, 3) : t('lib.envGym')}
              </span>
              <em>{t('lib.change')}</em>
            </button>
          )}
          <Chips value={group} options={chipOptions} onChange={setGroup} />
          {home && group !== 'routines' && <Chips value={area} options={areaOptions} onChange={setArea} />}
          {home && group === 'routines' && <Chips value={cat} options={catOptions} onChange={setCat} />}
        </div>
      }
    >
      <div key={`${section}|${gear?.join() ?? ''}`} className="env-fade">
      {showRoutines && group === 'all' && (
        <section>
          <h2 className="lib-section">{t('lib.routines')}</h2>
          <div className="tpl-scroller">
            {routines.map((tpl) => (
              <TemplateCard key={tpl.id} tpl={tpl} />
            ))}
          </div>
        </section>
      )}

      {showRoutines &&
        group === 'routines' &&
        LEVELS.map((level) => {
          const items = routines.filter((r) => r.level === level && (cat === 'all' || categoryOf.get(r.id) === cat));
          return items.length ? (
            <section key={level}>
              <h2 className="lib-section">{levelLabel(level)}</h2>
              <div className="tpl-grid">
                {items.map((tpl) => (
                  <TemplateCard key={tpl.id} tpl={tpl} />
                ))}
              </div>
            </section>
          ) : null;
        })}

      {group !== 'routines' &&
        sectionsList.map(({ g, items }) => (
          <section key={g}>
            <h2 className="lib-section">
              {groupLabel(g as ExerciseGroup)} <span className="lib-count num">{items.length}</span>
            </h2>
            <div className="lib-grid">
              {items.map((e) => (
                <button key={e.id} className="lib-card" onClick={() => navigate(`/library/exercise/${e.id}`)}>
                  <span className="lib-art">
                    <ExerciseThumb anim={e.anim} video={e.video} fit="scene" />
                    {e.level && <span className={`lib-level is-${e.level.toLowerCase()}`}>{levelLabel(e.level)}</span>}
                  </span>
                  <span className="lib-name">{e.name}</span>
                  <span className="lib-sub">{e.primary.slice(0, 2).map(muscleLabel).join(' · ') || groupLabel('custom')}</span>
                </button>
              ))}
            </div>
          </section>
        ))}

      {group !== 'routines' && list.length === 0 && <EmptyState icon="search" title={t('lib.noMatch')} text={t('lib.noMatchText')} />}
      </div>
    </Screen>
  );
}

/** A library routine card. Its category shows when the name doesn't already say it ("HIIT Express" → Cardio Workout). */
function TemplateCard({ tpl }: { tpl: RoutineTemplate }) {
  const kind = categoryLabel(routineCategory(tpl.exercises));
  return (
    <button className={`tpl-card color-${tpl.color}`} onClick={() => navigate(`/library/routine/${tpl.id}`)}>
      <span className="tpl-glow" />
      <span className="badge">{levelLabel(tpl.level)}</span>
      <strong>{tpl.name}</strong>
      {!tpl.name.includes(kind) && <span className="tpl-kind">{kind}</span>}
      <span className="tpl-meta">
        <Icon name="clock" size={13} /> {t('time.minutes', { n: tpl.minutes })} · {t('n.exercises', { n: tpl.exercises.length })}
      </span>
      <span className="tpl-meta">{tpl.equipment}</span>
    </button>
  );
}
