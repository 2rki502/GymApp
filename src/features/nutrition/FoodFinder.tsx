import { useEffect, useMemo, useRef, useState } from 'react';
import { FOODS } from '@/data/foods';
import {
  extrasFor, itemFromEntry, lastAmount, loggedProduct, nutritionFor, parseScannedCode, searchBuiltIn,
  type BuiltInFood, type FoodItem, type MacroKey, type Serving,
} from '@/domain/food';
import { uid } from '@/domain/id';
import { MEALS, mealForHour, recentFoods } from '@/domain/nutrition';
import type { FoodEntry, LocalDate, Meal } from '@/domain/types';
import { fmtNumber, parseDecimal } from '@/domain/units';
import { getLang, joinList, t, type Key } from '@/i18n';
import { foodApi, type LookupResult, type SearchResult } from '@/lib/foodApi';
import { preloadScanner, ScannerError, startScanner, type ScanError, type Scanner } from '@/lib/scanner';
import { vibrate } from '@/lib/feedback';
import { useData } from '@/store/useData';
import { Chips } from '@/ui/controls';
import { toast } from '@/ui/dialogs';
import { Icon } from '@/ui/Icon';
import { Sheet } from '@/ui/Sheet';
import { MACROS } from './parts';

/** What the manual form starts with when a lookup hands over to it. */
export interface FoodPrefill {
  name: string;
  kcal?: number;
  protein?: number;
  carbs?: number;
  fat?: number;
  brand?: string;
  barcode?: string;
  /** why the form opened: shown as a short note above it */
  reason?: 'missing' | 'notFound' | 'edit' | 'manual';
}

type View = { kind: 'find' } | { kind: 'scan' } | { kind: 'detail'; item: FoodItem; from: 'find' | 'scan' };

const fmt = (n: number) => fmtNumber(n, n % 1 ? 1 : 0);
const unitLabel = (u: 'g' | 'ml') => t(u === 'ml' ? 'unit.ml' : 'unit.g');

function builtInItem(f: BuiltInFood): FoodItem {
  const lang = getLang();
  return {
    source: 'builtin', id: `usda:${f.id}`, name: lang === 'ar' ? f.nameAr : f.name, unit: f.unit, per100: f.per100, missing: [], servings: f.servings,
    meta: { provider: 'usda', verification: 'reference', quality: 'complete', issues: [] },
  };
}

/** A food logged before, as something to log again. */
const recentItem = (e: FoodEntry): FoodItem => itemFromEntry(e, e.amount && e.unit ? `${fmt(e.amount)} ${unitLabel(e.unit)}` : '');

/** "2 × 1 can · 660 ml": several servings, with the total so the amount is never ambiguous. */
function multipleText(s: Serving, count: number, amount: number, unit: 'g' | 'ml'): string {
  const word = s.key === 'label' || s.key === 'package' ? servingText(s, unit) : t(`serv.${s.key}` as Key);
  return `${fmt(count)} × ${word} · ${fmt(amount)} ${unitLabel(unit)}`;
}

/** "1 can (330 ml)": a known serving word plus its weight, or a product's own printed serving. */
export function servingText(s: Serving, unit: 'g' | 'ml'): string {
  const amount = `${fmt(s.amount)} ${unitLabel(unit)}`;
  if (s.key === 'asLogged') return t('food.asLogged');
  if (s.key === 'label') return s.label && /\d/.test(s.label) ? s.label : `${s.label ?? ''} (${amount})`.trim();
  if (s.key === 'package') return t('food.wholePack', { amount: s.label || amount });
  if (s.key === 'per100') return `100 ${unitLabel(unit)}`;
  return `${t(`serv.${s.key}` as Key)} (${amount})`;
}

export function FoodFinder({ open, date, onClose, onManual }: { open: boolean; date: LocalDate; onClose: () => void; onManual: (p: FoodPrefill) => void }) {
  const [view, setView] = useState<View>({ kind: 'find' });
  const [query, setQuery] = useState('');

  useEffect(() => {
    if (open) {
      setView({ kind: 'find' });
      setQuery('');
    }
  }, [open]);

  const save = (item: FoodItem, amount: number, serving: string, meal: Meal, from: 'find' | 'scan' = 'find') => {
    const n = nutritionFor(item.per100!, amount);
    const source = item.source === 'recent' ? (item.portionOnly ? 'manual' : item.barcode ? 'off' : 'builtin') : item.source;
    useData.getState().saveFood({
      id: uid(),
      date,
      createdAt: new Date().toISOString(),
      meal,
      name: item.name.slice(0, 60),
      ...n,
      brand: item.brand,
      barcode: item.barcode,
      source,
      ...(item.portionOnly ? {} : { amount: Math.round(amount * 10) / 10, unit: item.unit, servingLabel: serving, per100: item.per100! }),
      ...(item.missing.length ? { missing: item.missing } : {}),
    });
    vibrate(15);
    // Scanning a shop's worth of items: go straight back to the camera for the next one.
    if (from === 'scan') {
      toast(t('food.addedScanNext'), 'success');
      setView({ kind: 'scan' });
      setScanRun((n) => n + 1);
      return;
    }
    toast(t('nut.foodAdded'), 'success');
    onClose();
  };
  const [scanRun, setScanRun] = useState(0);

  /** Log a recent food again, same amount, into the meal for this time of day. */
  const quickAdd = (e: FoodEntry) => {
    const { id: _id, createdAt: _c, date: _d, meal: _m, ...rest } = e;
    const meal = mealForHour(new Date().getHours());
    useData.getState().saveFood({ ...rest, id: uid(), date, createdAt: new Date().toISOString(), meal });
    vibrate(15);
    toast(t('food.quickAdded', { name: e.name, meal: t(`meal.${meal}`) }), 'success');
  };

  const toManual = (p: FoodPrefill) => {
    onClose();
    onManual(p);
  };

  const back =
    view.kind === 'find' ? (
      <button className="nav-btn" onClick={onClose}>
        {t('common.cancel')}
      </button>
    ) : (
      <button className="nav-btn" onClick={() => setView({ kind: 'find' })}>
        <Icon name="chevronLeft" size={20} stroke={2.4} /> {t('common.back')}
      </button>
    );

  return (
    <Sheet open={open} onClose={onClose} title={t('nut.addFood')} left={back} full className="ff-sheet">
      {view.kind === 'find' && (
        <FindView
          query={query}
          setQuery={setQuery}
          onPick={(item) => setView({ kind: 'detail', item, from: 'find' })}
          onScan={() => setView({ kind: 'scan' })}
          onManual={() => toManual({ name: query.trim(), reason: 'manual' })}
          onQuick={quickAdd}
        />
      )}
      {view.kind === 'scan' && (
        <ScanView
          key={scanRun}
          onFound={(item) => setView({ kind: 'detail', item, from: 'scan' })}
          onManual={(barcode) => toManual({ name: '', barcode, reason: 'notFound' })}
          onSearch={() => setView({ kind: 'find' })}
        />
      )}
      {view.kind === 'detail' && (
        <DetailView
          key={view.item.id}
          item={view.item}
          onAdd={(item, amount, serving, meal) => save(item, amount, serving, meal, view.from)}
          onEdit={(p) => toManual(p)}
        />
      )}
    </Sheet>
  );
}

// ── Find ───────────────────────────────────────────────────────────────────

function FindView({ query, setQuery, onPick, onScan, onManual, onQuick }: {
  query: string;
  setQuery: (q: string) => void;
  onPick: (item: FoodItem) => void;
  onScan: () => void;
  onManual: () => void;
  /** log a food again straight away, exactly as last time */
  onQuick: (e: FoodEntry) => void;
}) {
  const foodLog = useData((s) => s.foodLog);
  const favorites = useData((s) => s.foodFavorites);
  const lang = getLang();
  const q = query.trim();
  const recent = useMemo(() => recentFoods(foodLog, 8), [foodLog]);
  const recentHits = useMemo(() => {
    if (!q) return recent;
    const ql = q.toLowerCase();
    return recentFoods(foodLog, 50).filter((e) => e.name.toLowerCase().includes(ql) || e.brand?.toLowerCase().includes(ql)).slice(0, 4);
  }, [q, recent, foodLog]);
  const common = useMemo(() => searchBuiltIn(q, FOODS).slice(0, 12), [q]);
  const [online, setOnline] = useState<{ query: string; result: SearchResult | 'loading' } | null>(null);
  const reqRef = useRef(0);

  const searchOnline = (text = q) => {
    if (text.length < 2) return;
    const id = ++reqRef.current;
    setOnline({ query: text, result: 'loading' });
    void foodApi.search(text, lang).then((result) => {
      if (reqRef.current === id) setOnline({ query: text, result });
    });
  };

  // Nothing on the device matches: look online automatically after a pause (the client stays
  // within the database's rate limit, and results are cached).
  useEffect(() => {
    if (q.length < 3 || common.length || recentHits.length) return;
    const h = setTimeout(() => searchOnline(q), 800);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q, common.length, recentHits.length]);

  const shown = online && online.query === q ? online.result : null;

  return (
    <div className="ff">
      <div className="ff-bar">
        <label className="ff-search">
          <Icon name="search" size={18} />
          <input
            type="search"
            enterKeyHint="search"
            dir="auto"
            placeholder={t('food.searchPlaceholder')}
            aria-label={t('food.searchPlaceholder')}
            value={query}
            maxLength={60}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && searchOnline()}
          />
          {query && (
            <button className="ff-clear" onClick={() => setQuery('')} aria-label={t('food.clear')}>
              <Icon name="x" size={16} stroke={2.6} />
            </button>
          )}
        </label>
        <button className="ff-scan" onClick={onScan} onPointerDown={preloadScanner} aria-label={t('food.scanAria')}>
          <Icon name="scan" size={22} stroke={2.2} />
          <span>{t('food.scan')}</span>
        </button>
      </div>

      {!q && favorites.length > 0 && (
        <Section title={t('food.favorites')}>
          {favorites.slice(0, 8).map((it) => (
            <ResultRow
              key={it.id}
              name={it.name}
              sub={[it.brand, it.servings[0] ? servingText(it.servings[0], it.unit) : null].filter(Boolean).join(' · ')}
              image={it.image}
              kcal={it.per100 ? (it.servings[0] ? nutritionFor(it.per100, it.servings[0].amount).kcal : it.per100.kcal) : null}
              onClick={() => onPick(it)}
            />
          ))}
        </Section>
      )}

      {recentHits.length > 0 && (
        <Section title={t(q ? 'food.yourFoods' : 'food.recent')}>
          {recentHits.map((e) => (
            <ResultRow
              key={e.id}
              name={e.name}
              sub={e.servingLabel ?? e.brand}
              kcal={e.kcal}
              kcalNote={t('food.asLoggedShort')}
              onClick={() => onPick(recentItem(e))}
              onQuick={() => onQuick(e)}
            />
          ))}
        </Section>
      )}

      {common.length > 0 && (
        <Section title={t('food.common')}>
          {common.map((f) => (
            <ResultRow
              key={f.id}
              name={lang === 'ar' ? f.nameAr : f.name}
              sub={f.servings[0] ? servingText(f.servings[0], f.unit) : undefined}
              kcal={f.servings[0] ? nutritionFor(f.per100, f.servings[0].amount).kcal : f.per100.kcal}
              kcalNote={f.servings[0] ? undefined : t('food.per100', { unit: unitLabel(f.unit) })}
              onClick={() => onPick(builtInItem(f))}
            />
          ))}
        </Section>
      )}

      {q.length >= 2 && (
        <Section title={t('food.products')}>
          {!shown && (
            <button className="ff-row ff-action" onClick={() => searchOnline()}>
              <Icon name="search" size={18} />
              <span>{t('food.searchOnline', { q })}</span>
            </button>
          )}
          {shown === 'loading' && <p className="ff-status">{t('food.searching')}</p>}
          {shown && shown !== 'loading' && shown.status === 'ok' && shown.items.length === 0 && <p className="ff-status">{t('food.noResults', { q })}</p>}
          {shown && shown !== 'loading' && shown.status === 'ok' &&
            shown.items.slice(0, 15).map((it) => (
              <ResultRow
                key={it.id}
                name={it.name}
                sub={[it.brand, it.servings[0] ? servingText(it.servings[0], it.unit) : null].filter(Boolean).join(' · ')}
                image={it.image}
                kcal={it.per100 ? (it.servings[0] ? nutritionFor(it.per100, it.servings[0].amount).kcal : it.per100.kcal) : null}
                kcalNote={it.per100 && !it.servings[0] ? t('food.per100', { unit: unitLabel(it.unit) }) : undefined}
                onClick={() => onPick(it)}
              />
            ))}
          {shown && shown !== 'loading' && shown.status !== 'ok' && (
            <div className="ff-problem">
              <p>{t(FAILURE_TEXT[shown.status])}</p>
              {shown.status !== 'offline' && (
                <button className="btn btn-sm" onClick={() => searchOnline()}>
                  {t('food.retry')}
                </button>
              )}
            </div>
          )}
          {shown && shown !== 'loading' && shown.status === 'ok' && shown.items.length > 0 && <p className="ff-credit">{t('food.creditOff')}</p>}
        </Section>
      )}

      {q.length === 1 && <p className="ff-status">{t('food.typeMore')}</p>}

      <button className="ff-row ff-action ff-manual" onClick={onManual}>
        <Icon name="edit" size={18} />
        <span>{q ? t('food.manualNamed', { q }) : t('food.manual')}</span>
      </button>
      {common.length > 0 && <p className="ff-credit">{t('food.creditUsda')}</p>}
    </div>
  );
}

const FAILURE_TEXT: Record<'busy' | 'offline' | 'timeout' | 'error', Key> = {
  busy: 'food.busy',
  offline: 'food.offline',
  timeout: 'food.timeout',
  error: 'food.error',
};

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="ff-section">
      <h3>{title}</h3>
      <div className="ff-list">{children}</div>
    </section>
  );
}

function ResultRow({ name, sub, kcal, kcalNote, image, onClick, onQuick }: {
  name: string;
  sub?: string | null;
  kcal: number | null;
  kcalNote?: string;
  image?: string;
  onClick: () => void;
  /** one-tap "log it again" */
  onQuick?: () => void;
}) {
  const row = (
    <button className="ff-row" onClick={onClick}>
      {image !== undefined && (
        <span className="ff-thumb" aria-hidden="true">
          {image ? <ProductImage src={image} /> : <Icon name="scan" size={16} />}
        </span>
      )}
      <span className="ff-main">
        <strong dir="auto">{name}</strong>
        {sub && <span dir="auto">{sub}</span>}
      </span>
      <span className="ff-kcal">
        {kcal === null ? (
          <span className="ff-missing">{t('food.incomplete')}</span>
        ) : (
          <>
            <span className="num">{fmtNumber(kcal, 0)}</span> {t('unit.kcal')}
            {kcalNote && <small>{kcalNote}</small>}
          </>
        )}
      </span>
      {!onQuick && <Icon name="chevronRight" size={16} stroke={2.4} className="ff-chev" />}
    </button>
  );
  if (!onQuick) return row;
  return (
    <div className="ff-row-wrap">
      {row}
      <button className="ff-quick" onClick={onQuick} aria-label={t('food.quickAdd', { name })}>
        <Icon name="plus" size={18} stroke={2.6} />
      </button>
    </div>
  );
}

/** Product photo: a neutral placeholder until it loads (the image server can take seconds), hidden if it fails. */
function ProductImage({ src }: { src: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  if (state === 'failed') return <Icon name="scan" size={16} />;
  return (
    <img
      src={src}
      alt=""
      loading="lazy"
      decoding="async"
      className={`ff-img ${state === 'ready' ? 'is-ready' : ''}`}
      onLoad={() => setState('ready')}
      onError={() => setState('failed')}
    />
  );
}

// ── Scan ───────────────────────────────────────────────────────────────────

type ScanState =
  | { kind: 'starting' }
  | { kind: 'scanning' }
  | { kind: 'camera'; error: ScanError }
  | { kind: 'looking'; code: string }
  | { kind: 'badCode'; reason: 'checksum' | 'format' | 'notProduct' | 'empty' }
  | { kind: 'notFound'; code: string }
  | { kind: 'failed'; code: string; status: 'busy' | 'offline' | 'timeout' | 'error' };

const CAMERA_TEXT: Record<ScanError, Key> = {
  insecure: 'food.camInsecure',
  unsupported: 'food.camUnsupported',
  denied: 'food.camDenied',
  noCamera: 'food.camNone',
  inUse: 'food.camInUse',
  failed: 'food.camFailed',
  cancelled: 'food.camFailed', // never shown: a cancelled start belongs to a screen that's gone
};
const CODE_TEXT: Record<'checksum' | 'format' | 'notProduct' | 'empty', Key> = {
  checksum: 'food.codeChecksum',
  format: 'food.codeFormat',
  notProduct: 'food.codeNotProduct',
  empty: 'food.codeFormat',
};

function ScanView({ onFound, onManual, onSearch }: { onFound: (item: FoodItem) => void; onManual: (barcode?: string) => void; onSearch: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const scanner = useRef<Scanner | null>(null);
  const alive = useRef(true);
  const [state, setState] = useState<ScanState>({ kind: 'starting' });
  const [typed, setTyped] = useState('');
  const [run, setRun] = useState(0); // bump to restart the camera
  const [torch, setTorch] = useState<{ on: boolean } | null>(null);
  const lang = getLang();

  const lookUp = async (raw: string, force = false) => {
    const parsed = parseScannedCode(raw);
    if (!parsed.ok) {
      setState({ kind: 'badCode', reason: parsed.reason });
      return;
    }
    const log = useData.getState().foodLog;
    const mine = loggedProduct(parsed.gtin, log);
    // A product the user entered by hand is theirs: shown instantly, also offline.
    if (mine && mine.source === 'manual') return onFound(recentItem(mine));
    setState({ kind: 'looking', code: parsed.gtin });
    const r: LookupResult = await foodApi.lookup(parsed.gtin, lang, undefined, { force });
    if (!alive.current) return;
    if (r.status === 'found') onFound(r.item);
    // Not in the database (or unreachable), but logged before: offer it as the user logged it.
    else if (mine) onFound(recentItem(mine));
    else if (r.status === 'notFound') setState({ kind: 'notFound', code: parsed.gtin });
    else setState({ kind: 'failed', code: parsed.gtin, status: r.status });
  };

  useEffect(() => {
    alive.current = true;
    const video = videoRef.current;
    if (!video) return;
    const ctrl = new AbortController();
    setState({ kind: 'starting' });
    setTorch(null);
    startScanner(
      video,
      (raw) => {
        scanner.current?.stop();
        setTorch(null);
        void lookUp(raw);
      },
      ctrl.signal,
      // A retail barcode with a correct check digit is taken on the first read.
      (raw) => parseScannedCode(raw).ok,
    )
      .then((s) => {
        if (ctrl.signal.aborted) return s.stop();
        scanner.current = s;
        if (s.torch) setTorch({ on: false });
        setState((cur) => (cur.kind === 'starting' ? { kind: 'scanning' } : cur));
      })
      .catch((e) => {
        const reason = e instanceof ScannerError ? e.reason : 'failed';
        if (!ctrl.signal.aborted && reason !== 'cancelled') setState({ kind: 'camera', error: reason });
      });
    return () => {
      ctrl.abort();
      alive.current = false;
      scanner.current?.stop();
      scanner.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [run]);

  const submitTyped = () => {
    scanner.current?.stop();
    setTorch(null);
    void lookUp(typed.replace(/\s+/g, ''));
  };
  const toggleTorch = async () => {
    if (!torch || !scanner.current?.torch) return;
    if (await scanner.current.torch(!torch.on)) setTorch({ on: !torch.on });
  };
  const cameraLive = state.kind === 'scanning' || state.kind === 'starting';

  return (
    <div className="ff-scanview">
      <div className={`ff-camera ${cameraLive ? 'is-live' : ''} ${state.kind === 'looking' ? 'is-hit' : ''}`}>
        <video ref={videoRef} playsInline muted aria-hidden="true" />
        {(cameraLive || state.kind === 'looking') && <span className="ff-frame" aria-hidden="true" />}
        {torch && cameraLive && (
          <button className={`ff-torch ${torch.on ? 'is-on' : ''}`} onClick={toggleTorch} aria-pressed={torch.on} aria-label={t('food.torch')}>
            <Icon name="bolt" size={18} stroke={2.4} />
          </button>
        )}
        <p className="ff-camera-msg" role="status" aria-live="polite">
          {state.kind === 'starting' && t('food.startingCamera')}
          {state.kind === 'scanning' && t('food.scanHint')}
          {state.kind === 'camera' && t(CAMERA_TEXT[state.error])}
          {state.kind === 'looking' && t('food.looking', { code: state.code })}
          {state.kind === 'badCode' && t(CODE_TEXT[state.reason])}
          {state.kind === 'notFound' && t('food.notFoundText', { code: state.code })}
          {state.kind === 'failed' && t(FAILURE_TEXT[state.status])}
        </p>
      </div>

      {state.kind === 'notFound' && (
        <div className="ff-missing-opts">
          <button className="ff-row ff-action" onClick={() => onManual(state.code)}>
            <Icon name="edit" size={18} />
            <span>
              <strong>{t('food.enterFromLabel')}</strong>
              <small>{t('food.enterFromLabelSub')}</small>
            </span>
          </button>
          <button className="ff-row ff-action" onClick={onSearch}>
            <Icon name="search" size={18} />
            <span>
              <strong>{t('food.searchByName')}</strong>
              <small>{t('food.searchByNameSub')}</small>
            </span>
          </button>
          <a className="ff-row ff-action" href={`https://world.openfoodfacts.org/product/${state.code}`} target="_blank" rel="noopener noreferrer">
            <Icon name="globe" size={18} />
            <span>
              <strong>{t('food.addToOff')}</strong>
              <small>{t('food.addToOffSub')}</small>
            </span>
          </a>
          <button className="btn btn-block" onClick={() => setRun((n) => n + 1)}>
            {t('food.scanAgain')}
          </button>
        </div>
      )}

      {(state.kind === 'badCode' || state.kind === 'failed') && (
        <div className="btn-row ff-scan-actions">
          <button className="btn" onClick={() => setRun((n) => n + 1)}>
            {t('food.scanAgain')}
          </button>
          {state.kind === 'failed' && state.status !== 'offline' ? (
            <button className="btn btn-primary" onClick={() => void lookUp(state.code, true)}>
              {t('food.retry')}
            </button>
          ) : (
            <button className="btn btn-primary" onClick={() => onManual(state.kind === 'failed' ? state.code : undefined)}>
              {t('food.manual')}
            </button>
          )}
        </div>
      )}

      <form
        className="ff-typecode"
        onSubmit={(e) => {
          e.preventDefault();
          submitTyped();
        }}
      >
        <label>
          <span>{t('food.typeCode')}</span>
          <input
            inputMode="numeric"
            autoComplete="off"
            dir="ltr"
            placeholder="6281007023504"
            value={typed}
            maxLength={20}
            onChange={(e) => setTyped(e.target.value.replace(/[^\d\s]/g, ''))}
          />
        </label>
        <button className="btn btn-primary" disabled={typed.replace(/\s/g, '').length < 8 || state.kind === 'looking'}>
          {t('food.lookup')}
        </button>
      </form>
    </div>
  );
}

// ── Detail ─────────────────────────────────────────────────────────────────

/** The serving to start from: what the user ate last time, else the label serving. */
function startingServing(options: Serving[], last: number | null, portionOnly?: boolean): { pick: number | 'custom'; count: number; custom: string } {
  if (last && !portionOnly) {
    for (let i = 0; i < options.length; i++) {
      const k = last / options[i].amount;
      if (k >= 0.5 && k <= 20 && Math.abs(k * 2 - Math.round(k * 2)) < 0.01) return { pick: i, count: Math.round(k * 2) / 2, custom: '' };
    }
    return { pick: 'custom', count: 1, custom: String(Math.round(last * 10) / 10) };
  }
  return { pick: 0, count: 1, custom: '' };
}

const SOURCE_TEXT: Record<'reference' | 'community' | 'user', Key> = {
  reference: 'food.srcReference',
  community: 'food.srcCommunity',
  user: 'food.srcUser',
};

function DetailView({ item, onAdd, onEdit }: {
  item: FoodItem;
  onAdd: (item: FoodItem, amount: number, serving: string, meal: Meal) => void;
  onEdit: (p: FoodPrefill) => void;
}) {
  const options = useMemo<Serving[]>(
    () => (item.portionOnly ? item.servings : [...item.servings, { key: 'per100', amount: 100 }]),
    [item],
  );
  const start = useMemo(() => startingServing(options, lastAmount(item, useData.getState().foodLog), item.portionOnly), [options, item]);
  const [pick, setPick] = useState<number | 'custom'>(start.pick);
  const [count, setCount] = useState(start.count);
  const [custom, setCustom] = useState(start.custom);
  const [meal, setMeal] = useState<Meal>(() => mealForHour(new Date().getHours()));
  const favorite = useData((s) => s.foodFavorites.some((f) => f.id === item.id));

  const unit = unitLabel(item.unit);
  const serving = pick === 'custom' ? null : options[pick];
  const amount = serving ? serving.amount * count : parseDecimal(custom) ?? 0;
  const label =
    serving === null || serving.key === 'per100'
      ? `${fmt(amount)} ${unit}`
      : count === 1
        ? servingText(serving, item.unit)
        : multipleText(serving, count, amount, item.unit);
  const n = item.per100 ? nutritionFor(item.per100, amount) : null;
  const extra = item.extras && !item.portionOnly ? extrasFor(item.extras, amount) : null;
  const valid = amount > 0 && amount <= 5000;
  const missingNames = item.missing.map((m: MacroKey) => t(MACROS.find((x) => x.key === m)!.label));
  const prefillBase = { name: item.name, brand: item.brand, barcode: item.barcode };
  const meta = item.meta;
  const warn = meta?.issues.filter((i) => i !== 'energyUnitFixed') ?? [];
  const extraRows = extra
    ? ([
        ['food.satFat', extra.satFat, 'unit.g'],
        ['food.sugar', extra.sugar, 'unit.g'],
        ['food.fiber', extra.fiber, 'unit.g'],
        ['food.sodium', extra.sodiumMg, 'food.mg'],
      ] as const).filter(([, v]) => v !== null)
    : [];

  return (
    <div className="ff-detail">
      <header className="ff-head">
        {item.image && (
          <span className="ff-head-img">
            <ProductImage src={item.image} />
          </span>
        )}
        <div>
          <h2 dir="auto">{item.name}</h2>
          {(item.brand || item.barcode) && (
            <p dir="auto">{[item.brand, item.barcode && t('food.barcode', { code: item.barcode })].filter(Boolean).join(' · ')}</p>
          )}
        </div>
        {item.per100 && (
          <button
            className={`ff-star ${favorite ? 'is-on' : ''}`}
            onClick={() => useData.getState().toggleFavorite(item)}
            aria-pressed={favorite}
            aria-label={t(favorite ? 'food.unfavorite' : 'food.favorite')}
          >
            <Icon name="heart" size={20} stroke={2.2} fill={favorite} />
          </button>
        )}
      </header>

      {meta && (
        <p className={`ff-source is-${meta.verification}`}>
          <Icon name={meta.verification === 'reference' ? 'check' : meta.verification === 'user' ? 'user' : 'globe'} size={13} stroke={2.4} />
          {t(SOURCE_TEXT[meta.verification])}
        </p>
      )}

      {!item.per100 ? (
        <div className="ff-warn">
          <Icon name="warning" size={20} />
          <div>
            <strong>{t('food.missingTitle')}</strong>
            <p>{t('food.missingText')}</p>
            <button className="btn btn-primary btn-sm" onClick={() => onEdit({ ...prefillBase, reason: 'missing' })}>
              {t('food.addNutrition')}
            </button>
          </div>
        </div>
      ) : (
        <>
          {warn.length > 0 && (
            <div className="ff-warn is-soft" role="note">
              <Icon name="warning" size={18} />
              <p>{t('food.checkLabel')}</p>
            </div>
          )}
          <div className="field">
            <span>{t('food.serving')}</span>
            <div className="chips ff-servings" role="radiogroup" aria-label={t('food.serving')}>
              {options.map((s, i) => (
                <button key={`${s.key}-${i}`} role="radio" aria-checked={pick === i} className={`chip ${pick === i ? 'is-active' : ''}`} onClick={() => setPick(i)}>
                  {servingText(s, item.unit)}
                </button>
              ))}
              {!item.portionOnly && (
                <button role="radio" aria-checked={pick === 'custom'} className={`chip ${pick === 'custom' ? 'is-active' : ''}`} onClick={() => setPick('custom')}>
                  {t('food.custom')}
                </button>
              )}
            </div>
          </div>

          {pick === 'custom' ? (
            <label className="field ff-amount">
              <span>{t('food.amount')}</span>
              <div className="ff-amount-input">
                <input className="input num" inputMode="decimal" autoFocus value={custom} placeholder="0" onChange={(e) => setCustom(e.target.value.slice(0, 6))} />
                <span>{unit}</span>
              </div>
            </label>
          ) : (
            <div className="field">
              <span>{t('food.howMany')}</span>
              <div className="ff-count">
                <button onClick={() => setCount((c) => Math.max(0.5, c - 0.5))} disabled={count <= 0.5} aria-label={t('common.decrease', { label: t('food.howMany') })}>
                  <Icon name="minus" size={20} stroke={2.6} />
                </button>
                <strong className="num">{fmt(count)}</strong>
                <button onClick={() => setCount((c) => Math.min(20, c + 0.5))} aria-label={t('common.increase', { label: t('food.howMany') })}>
                  <Icon name="plus" size={20} stroke={2.6} />
                </button>
              </div>
            </div>
          )}

          <div className="ff-totals" aria-live="polite">
            <div className="ff-kcal-big">
              <strong className="num">{n && valid ? fmtNumber(n.kcal, 0) : '–'}</strong>
              <span>{t('unit.kcal')}</span>
            </div>
            <div className="ff-macros">
              {MACROS.map((m) => {
                const unknown = item.missing.includes(m.key);
                return (
                  <div key={m.key} className={unknown ? 'is-missing' : ''}>
                    <span>{t(m.label)}</span>
                    <strong className="num">{n && valid && !unknown ? `${fmt(n[m.key])} ${t('unit.g')}` : '–'}</strong>
                  </div>
                );
              })}
            </div>
            {!item.portionOnly && valid && <p className="ff-for">{t('food.forAmount', { amount: `${fmt(amount)} ${unit}` })}</p>}
          </div>
          {missingNames.length > 0 && <p className="ff-note">{t('food.missingMacros', { list: joinList(missingNames) })}</p>}
          {meta?.issues.includes('energyUnitFixed') && <p className="ff-note">{t('food.kjFixed')}</p>}

          <div className="field">
            <span>{t('nut.meal')}</span>
            <Chips value={meal} onChange={setMeal} options={MEALS.map((m) => ({ value: m, label: t(`meal.${m}`) }))} />
          </div>

          <button className="btn btn-primary btn-block ff-add" disabled={!valid} onClick={() => onAdd(item, amount, label, meal)}>
            <Icon name="plus" size={18} stroke={2.6} /> {t('food.addTo', { meal: t(`meal.${meal}`) })}
          </button>

          {(extraRows.length > 0 || meta?.ingredients || meta?.allergens?.length) && (
            <details className="ff-more">
              <summary>{t('food.moreInfo')}</summary>
              {extraRows.length > 0 && valid && (
                <dl className="ff-extras">
                  {extraRows.map(([k, v, u]) => (
                    <div key={k}>
                      <dt>{t(k)}</dt>
                      <dd className="num">
                        {fmt(v as number)} {t(u)}
                      </dd>
                    </div>
                  ))}
                </dl>
              )}
              {meta?.allergens?.length ? (
                <p>
                  <strong>{t('food.allergens')}</strong> {meta.allergens.join(', ')}
                </p>
              ) : null}
              {meta?.ingredients && (
                <p dir="auto">
                  <strong>{t('food.ingredients')}</strong> {meta.ingredients}
                </p>
              )}
            </details>
          )}

          <button
            className="link ff-edit"
            onClick={() => onEdit({ ...prefillBase, ...(n && valid ? n : {}), reason: 'edit' })}
          >
            {t('food.editNutrition')}
          </button>
        </>
      )}
      <p className="ff-credit">{item.source === 'off' || (item.source === 'recent' && item.barcode && meta?.provider !== 'user') ? t('food.creditOff') : item.source === 'builtin' ? t('food.creditUsda') : ''}</p>
    </div>
  );
}
