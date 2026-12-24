import { create } from 'zustand';
import { persist } from 'zustand/middleware';

/**
 * Portal interactive tour state.
 *
 * Unlike a one-off walkthrough, this tour drives through each page in the
 * portal, highlights the key UI, explains what it does, and advances on
 * user click. State is persisted per-user:
 *
 *   dontShowAgain[userId] = true  -> never auto-open again
 *
 * If dontShowAgain is NOT set, the tour auto-opens on every login so
 * casual users who just skip past it get another chance next time.
 */
interface TourState {
  active: boolean;
  stepIndex: number;
  dontShowAgain: Record<string, boolean>;  // keyed by userId

  start: () => void;
  stop: () => void;
  next: () => void;
  prev: () => void;
  goTo: (i: number) => void;
  setDontShowAgain: (userId: string, value: boolean) => void;
  shouldAutoOpen: (userId: string) => boolean;
}

export const useTour = create<TourState>()(
  persist(
    (set, get) => ({
      active: false,
      stepIndex: 0,
      dontShowAgain: {},
      start: () => set({ active: true, stepIndex: 0 }),
      stop:  () => set({ active: false, stepIndex: 0 }),
      next:  () => set((s) => ({ stepIndex: s.stepIndex + 1 })),
      prev:  () => set((s) => ({ stepIndex: Math.max(0, s.stepIndex - 1) })),
      goTo:  (i) => set({ stepIndex: i }),
      setDontShowAgain: (userId, value) =>
        set((s) => ({ dontShowAgain: { ...s.dontShowAgain, [userId]: value } })),
      shouldAutoOpen: (userId) => !get().dontShowAgain[userId],
    }),
    { name: 'itamls-portal-tour' },
  ),
);
