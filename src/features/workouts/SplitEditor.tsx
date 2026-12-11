import { useMemo, useState } from 'react';
import { homeCategoryRoutines } from '@/data/plans';
import { weekdayName } from '@/domain/dates';
import { uid } from '@/domain/id';
import type { Routine, Split } from '@/domain/types';
import { t } from '@/i18n';
import { goBack, navigate } from '@/lib/router';
import { useTrainingPrefs } from '@/store/selectors';
import { useData } from '@/store/useData';
import { Group, Row, Toggle } from '@/ui/controls';
import { confirm, toast } from '@/ui/dialogs';
import { Screen } from '@/ui/Screen';
import './workouts.css';

export function SplitEditorScreen({ id }: { id: string }) {
  const existing = useData((s) => s.splits.find((x) => x.id === id));
  const routines = useData((s) => s.routines);
  const activeId = useData((s) => s.settings.activeSplitId);
  const { saveSplit, saveRoutine, deleteSplit, updateSettings } = useData();
  const prefs = useTrainingPrefs();
  // Training at home: every single category (Chest, Back, Core…) can be put on a day, even
  // without a routine for it yet. Picking one creates a home routine for it on save.
  const categories = useMemo(() => {
    if (!prefs || prefs.place === 'gym') return [];
    return homeCategoryRoutines({ env: 'home', gear: prefs.gear, level: prefs.level, goals: prefs.goals, age: prefs.age });
  }, [prefs]);
  const isNew = !existing;
  const [draft, setDraft] = useState<Split>(() => existing ?? { id: uid(), name: '', days: Array(7).fill(null) });
  const [makeActive, setMakeActive] = useState(isNew ? !activeId : activeId === draft.id);

  const onSave = () => {
    if (!draft.name.trim()) return toast(t('sp.nameRequired'), 'error');
    // Home categories picked for a day become routines the first time they are used.
    const created = new Map<string, string>();
    const days = draft.days.map((d) => {
      if (!d?.startsWith(CAT)) return d;
      const key = d.slice(CAT.length);
      if (!created.has(key)) {
        const c = categories.find((x) => x.key === key);
        if (!c) return null;
        const stamp = new Date().toISOString();
        // Don't clash with an existing routine of the same name (a gym "Legs", say).
        const taken = routines.some((x) => x.name.trim().toLowerCase() === c.name.toLowerCase());
        const r: Routine = { id: uid(), name: taken ? t('sp.homeCopy', { name: c.name }) : c.name, color: c.color, exercises: c.exercises.map((e) => ({ id: uid(), ...e })), createdAt: stamp, updatedAt: stamp };
        saveRoutine(r);
        created.set(key, r.id);
      }
      return created.get(key)!;
    });
    saveSplit({ ...draft, days, name: draft.name.trim() });
    if (makeActive) updateSettings({ activeSplitId: draft.id });
    else if (activeId === draft.id) updateSettings({ activeSplitId: null });
    toast(t('sp.saved'), 'success');
    goBack('/workouts');
  };

  return (
    <Screen
      title={isNew ? t('sp.new') : t('sp.edit')}
      left={
        <button className="nav-btn" onClick={() => goBack('/workouts')}>
          {t('common.cancel')}
        </button>
      }
      right={
        <button className="nav-btn is-strong" onClick={onSave} disabled={!draft.name.trim()}>
          {t('common.save')}
        </button>
      }
    >
      <input
        className="routine-name-input"
        placeholder={t('sp.namePlaceholder')}
        value={draft.name}
        onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        aria-label={t('sp.namePlaceholder')}
      />

      {routines.length === 0 && categories.length === 0 ? (
        <div className="card" style={{ marginTop: 16 }}>
          <p className="muted">{t('sp.needRoutines')}</p>
          <button className="btn btn-primary btn-sm" style={{ marginTop: 12 }} onClick={() => navigate('/workouts/routine/new')}>
            {t('sp.newRoutine')}
          </button>
        </div>
      ) : (
        <Group title={t('sp.schedule')} footer={t('sp.scheduleFooter')}>
          {draft.days.map((d, i) => (
            <div key={i} className="row">
              <span className="row-main">
                <span className="row-label">{weekdayName(i)}</span>
              </span>
              <select
                className={`day-select ${d ? 'is-train' : ''}`}
                value={d ?? ''}
                aria-label={t('sp.dayAria', { day: weekdayName(i) })}
                onChange={(e) => setDraft({ ...draft, days: draft.days.map((x, j) => (j === i ? e.target.value || null : x)) })}
              >
                <option value="">{t('wk.rest')}</option>
                {categories.length > 0 ? (
                  <>
                    {routines.length > 0 && (
                      <optgroup label={t('sp.myRoutines')}>
                        {routines.map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.name}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    <optgroup label={t('sp.homeCategories')}>
                      {categories.map((c) => (
                        <option key={c.key} value={CAT + c.key}>
                          {c.name}
                        </option>
                      ))}
                    </optgroup>
                  </>
                ) : (
                  routines.map((r) => (
                    <option key={r.id} value={r.id}>
                      {r.name}
                    </option>
                  ))
                )}
              </select>
            </div>
          ))}
        </Group>
      )}

      <Group>
        <Row label={t('sp.active')}>
          <Toggle label={t('sp.active')} checked={makeActive} onChange={setMakeActive} />
        </Row>
      </Group>

      {!isNew && (
        <button
          className="btn btn-danger btn-block"
          style={{ marginTop: 24 }}
          onClick={async () => {
            if (await confirm({ title: t('wk.deleteTitle', { name: draft.name }), message: t('sp.routinesKept'), confirmLabel: t('common.delete'), destructive: true })) {
              deleteSplit(draft.id);
              goBack('/workouts');
            }
          }}
        >
          {t('sp.delete')}
        </button>
      )}
    </Screen>
  );
}

/** Day value for a home category that has no routine yet. */
const CAT = 'cat:';

