export type OnboardingStep = 'goal' | 'goal2' | 'place' | 'gear' | 'level' | 'split' | 'about' | 'body' | 'activity' | 'result';

interface OnboardingState {
  nutrition: unknown;
  settings: { activeSplitId: string | null; workoutPlace: string | null };
  splits: { id: string }[];
}

/**
 * The start-up questions (goal2 = the optional secondary goal) this user still has to answer (empty = straight into the app).
 * Three parts are required: where they train (with home equipment and experience),
 * nutrition targets, and an active training split. Someone who already has some is only
 * asked for the rest. 'gear' is skipped on screen for people who train only at a gym.
 */
export function onboardingSteps(s: OnboardingState): OnboardingStep[] {
  const needsNutrition = s.nutrition === null;
  const needsPlace = !s.settings.workoutPlace;
  const needsSplit = !s.splits.some((sp) => sp.id === s.settings.activeSplitId);
  const steps: OnboardingStep[] = [];
  if (needsNutrition) steps.push('goal', 'goal2');
  if (needsPlace) steps.push('place', 'gear', 'level');
  if (needsSplit) steps.push('split');
  if (needsNutrition) steps.push('about', 'body', 'activity', 'result');
  return steps;
}
