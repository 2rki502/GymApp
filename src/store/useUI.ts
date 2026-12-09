import { create } from 'zustand';
import type { ID, Workout } from '@/domain/types';

/** Ephemeral UI state (not persisted). */
interface UIState {
  sessionOpen: boolean;
  /** Workout just finished → summary sheet */
  summary: Workout | null;
  workoutsTab: 'routines' | 'history' | 'splits';
  progressTab: 'overview' | 'body' | 'strength' | 'photos';
  librarySection: 'gym' | 'home';
  /** Exercise detail opened as a sheet from inside a live session */
  peekExercise: ID | null;
  /** Workout preference sheet open from Settings, Library or Home */
  prefsSheet: 'place' | 'gear' | 'level' | 'goal' | 'goal2' | null;
  /** Review of routine exercises that don't fit the current preferences */
  conflictsOpen: boolean;
  set: (patch: Partial<Omit<UIState, 'set'>>) => void;
}

export const useUI = create<UIState>((set) => ({
  sessionOpen: true,
  summary: null,
  workoutsTab: 'routines',
  progressTab: 'overview',
  librarySection: 'gym',
  peekExercise: null,
  prefsSheet: null,
  conflictsOpen: false,
  set: (patch) => set(patch),
}));
