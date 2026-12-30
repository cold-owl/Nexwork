/**
 * Draftwork World — Single-form character / hover-vehicle transformation state.
 *
 * Pure TypeScript state machine. The player keeps one physical identity and
 * world-space pose; only the active movement form changes.
 */

export type WorldMovementForm = 'character' | 'vehicle';
export type WorldTransformationDirection = 'to-vehicle' | 'to-character';

export interface WorldTransformationState {
  form: WorldMovementForm;
  transition: {
    direction: WorldTransformationDirection;
    elapsedSec: number;
    durationSec: number;
  } | null;
}

export interface WorldTransformationStep {
  state: WorldTransformationState;
  progress: number;
  completed: boolean;
  completedForm: WorldMovementForm | null;
}

export const WORLD_TRANSFORMATION_DURATION_SEC = 0.82;
export const WORLD_TRANSFORMATION_REDUCED_DURATION_SEC = 0.24;

const clamp01 = (v: number) => Math.max(0, Math.min(1, v));

export function createInitialWorldTransformationState(): WorldTransformationState {
  return { form: 'character', transition: null };
}

/** Request the one-button form toggle. Requests during a transition are ignored. */
export function requestWorldFormToggle(
  state: WorldTransformationState,
  reducedMotion = false,
): WorldTransformationState {
  if (state.transition) return state;

  const direction: WorldTransformationDirection =
    state.form === 'character' ? 'to-vehicle' : 'to-character';

  return {
    form: state.form,
    transition: {
      direction,
      elapsedSec: 0,
      durationSec: reducedMotion
        ? WORLD_TRANSFORMATION_REDUCED_DURATION_SEC
        : WORLD_TRANSFORMATION_DURATION_SEC,
    },
  };
}

/** Smoothstep animation progress in [0, 1], or zero while no transition is active. */
export function getWorldTransformationProgress(state: WorldTransformationState): number {
  if (!state.transition) return 0;
  const t = clamp01(state.transition.elapsedSec / Math.max(0.001, state.transition.durationSec));
  return t * t * (3 - 2 * t);
}

export function getWorldTransformationTargetForm(
  state: WorldTransformationState,
): WorldMovementForm {
  if (!state.transition) return state.form;
  return state.transition.direction === 'to-vehicle' ? 'vehicle' : 'character';
}

/** Advance the short transition without moving or replacing the player entity. */
export function stepWorldTransformation(
  state: WorldTransformationState,
  rawDtSec: number,
): WorldTransformationStep {
  if (!state.transition) {
    return { state, progress: 0, completed: false, completedForm: null };
  }

  const dt = Number.isFinite(rawDtSec) ? Math.max(0, Math.min(0.1, rawDtSec)) : 0;
  const elapsedSec = Math.min(state.transition.durationSec, state.transition.elapsedSec + dt);
  const progress = clamp01(elapsedSec / Math.max(0.001, state.transition.durationSec));

  if (progress >= 1) {
    const form = getWorldTransformationTargetForm(state);
    return {
      state: { form, transition: null },
      progress: 1,
      completed: true,
      completedForm: form,
    };
  }

  const next = {
    ...state,
    transition: { ...state.transition, elapsedSec },
  };
  const t = clamp01(elapsedSec / Math.max(0.001, next.transition!.durationSec));
  return {
    state: next,
    progress: t * t * (3 - 2 * t),
    completed: false,
    completedForm: null,
  };
}
