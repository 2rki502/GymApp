import { describe, expect, it } from 'vitest';
import { onboardingSteps } from './onboarding';

const state = (o: { nutrition?: boolean; activeSplitId?: string | null; splits?: string[]; place?: string | null }) => ({
  nutrition: o.nutrition ? {} : null,
  settings: { activeSplitId: o.activeSplitId ?? null, workoutPlace: o.place ?? null },
  splits: (o.splits ?? []).map((id) => ({ id })),
});

const PREFS = ['place', 'gear', 'level'];

describe('onboarding steps', () => {
  it('asks a new user every question: goal, where they train, then the split it shapes', () => {
    expect(onboardingSteps(state({}))).toEqual(['goal', 'goal2', ...PREFS, 'split', 'about', 'body', 'activity', 'result']);
  });

  it('asks only for the split when nutrition and workout preferences are set up', () => {
    expect(onboardingSteps(state({ nutrition: true, place: 'gym' }))).toEqual(['split']);
  });

  it('treats an active split that no longer exists as missing', () => {
    expect(onboardingSteps(state({ nutrition: true, place: 'home', activeSplitId: 'gone', splits: ['other'] }))).toEqual(['split']);
  });

  it('lets the user in once nutrition, preferences and an existing split are set', () => {
    expect(onboardingSteps(state({ nutrition: true, place: 'both', activeSplitId: 's1', splits: ['s1'] }))).toEqual([]);
  });

  it('asks existing users only where they train, keeping their split and targets', () => {
    expect(onboardingSteps(state({ nutrition: true, activeSplitId: 's1', splits: ['s1'] }))).toEqual(PREFS);
  });

  it('still asks the nutrition questions, without the split, when only nutrition is missing', () => {
    expect(onboardingSteps(state({ place: 'gym', activeSplitId: 's1', splits: ['s1'] }))).toEqual(['goal', 'goal2', 'about', 'body', 'activity', 'result']);
  });
});
