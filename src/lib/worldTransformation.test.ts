import test from 'node:test';
import assert from 'node:assert/strict';
import {
  createInitialWorldTransformationState,
  getWorldTransformationProgress,
  getWorldTransformationTargetForm,
  requestWorldFormToggle,
  stepWorldTransformation,
} from './worldTransformation';

test('world transformation keeps one active form and completes in both directions', () => {
  let state = createInitialWorldTransformationState();
  assert.equal(state.form, 'character');
  assert.equal(state.transition, null);

  state = requestWorldFormToggle(state);
  assert.ok(state.transition);
  assert.equal(getWorldTransformationTargetForm(state), 'vehicle');
  const transitionInFlight = state;
  assert.equal(requestWorldFormToggle(state), transitionInFlight, 'a second toggle is ignored mid-transition');

  let completed = false;
  for (let i = 0; i < 12; i++) {
    const step = stepWorldTransformation(state, 0.1);
    state = step.state;
    completed ||= step.completed;
  }
  assert.equal(completed, true);
  assert.equal(state.form, 'vehicle');
  assert.equal(state.transition, null);

  state = requestWorldFormToggle(state);
  assert.equal(getWorldTransformationTargetForm(state), 'character');
  for (let i = 0; i < 12; i++) {
    state = stepWorldTransformation(state, 0.1).state;
  }
  assert.equal(state.form, 'character');
  assert.equal(state.transition, null);
});

test('reduced-motion transformation is shorter and reports bounded smooth progress', () => {
  let state = requestWorldFormToggle(createInitialWorldTransformationState(), true);
  assert.equal(state.transition?.durationSec, 0.24);

  const first = stepWorldTransformation(state, 0.1);
  state = first.state;
  assert.ok(first.progress > 0 && first.progress < 1);
  assert.ok(getWorldTransformationProgress(state) > 0);
  assert.equal(first.completed, false);

  const second = stepWorldTransformation(state, 0.1);
  state = second.state;
  assert.ok(second.progress > first.progress);
  const final = stepWorldTransformation(state, 0.1);
  assert.equal(final.completed, true);
  assert.equal(final.completedForm, 'vehicle');
  assert.equal(final.state.form, 'vehicle');
});
