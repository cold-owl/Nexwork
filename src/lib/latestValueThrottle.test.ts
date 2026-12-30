import assert from 'node:assert/strict';
import test from 'node:test';
import { createLatestValueThrottle, type LatestValueThrottleScheduler } from './latestValueThrottle';

function createFakeClock() {
  let nowMs = 1_000;
  let nextId = 0;
  const tasks = new Map<number, { at: number; callback: () => void }>();
  const scheduler: LatestValueThrottleScheduler = {
    setTimeout(callback, delayMs) {
      const id = ++nextId;
      tasks.set(id, { at: nowMs + delayMs, callback });
      return id as unknown as ReturnType<typeof setTimeout>;
    },
    clearTimeout(handle) {
      tasks.delete(handle as unknown as number);
    },
  };

  return {
    scheduler,
    now: () => nowMs,
    advance(ms: number) {
      nowMs += ms;
      while (true) {
        const next = [...tasks.entries()]
          .filter(([, task]) => task.at <= nowMs)
          .sort((a, b) => a[1].at - b[1].at)[0];
        if (!next) break;
        tasks.delete(next[0]);
        next[1].callback();
      }
    },
    pendingCount: () => tasks.size,
  };
}

test('sends immediately, then coalesces queued values to the latest sample', () => {
  const clock = createFakeClock();
  const sent: number[] = [];
  const queue = createLatestValueThrottle(
    75,
    (value: number) => {
      sent.push(value);
      return true;
    },
    { now: clock.now, scheduler: clock.scheduler },
  );

  queue.enqueue(1);
  queue.enqueue(2);
  clock.advance(30);
  queue.enqueue(3);
  clock.advance(44);
  assert.deepEqual(sent, [1]);
  clock.advance(1);

  assert.deepEqual(sent, [1, 3]);
  assert.equal(clock.pendingCount(), 0);
  queue.dispose();
});

test('clear cancels a trailing value and dispose prevents future sends', () => {
  const clock = createFakeClock();
  const sent: number[] = [];
  const queue = createLatestValueThrottle(
    75,
    (value: number) => {
      sent.push(value);
      return true;
    },
    { now: clock.now, scheduler: clock.scheduler },
  );

  queue.enqueue(1);
  queue.enqueue(2);
  queue.clear();
  clock.advance(100);
  assert.deepEqual(sent, [1]);

  // clear() only cancels the queued trailing value; dispose() is what closes
  // the throttle and rejects every subsequent enqueue.
  queue.dispose();
  queue.enqueue(3);
  queue.enqueue(4);
  clock.advance(100);
  assert.deepEqual(sent, [1]);
  assert.equal(clock.pendingCount(), 0);
});

test('a failed send does not consume the next send interval', () => {
  const clock = createFakeClock();
  const sent: number[] = [];
  let shouldFail = true;
  const queue = createLatestValueThrottle(
    75,
    (value: number) => {
      if (shouldFail) {
        shouldFail = false;
        return false;
      }
      sent.push(value);
      return true;
    },
    { now: clock.now, scheduler: clock.scheduler },
  );

  queue.enqueue(1);
  queue.enqueue(2);
  assert.deepEqual(sent, [2]);
  assert.equal(clock.pendingCount(), 0);
  queue.dispose();
});
