import type { Vitals } from '../Vitals.js';
import { EVENT_LOOP_DELAY } from './measurements.js';
import { safely } from './safely.js';

export interface EventLoopRecorderOptions {
  /** Tells apart processes that store to the same place (e.g. `api`, `worker`). */
  readonly name?: string;
  /** The longest stall within this interval is stored as a single measurement. */
  readonly everyMs?: number;
}

/** A stall is measured short by at most this much. */
const RESOLUTION_MS = 20;

/**
 * Measures how long the process stalls: until a long computation finishes, the process cannot attend to any other
 * request (event loop delay). It sets a short-interval timer and checks how late it runs. The returned function
 * stops the measuring.
 */
export function recordEventLoop(
  vitals: Vitals,
  { name = 'app', everyMs = 5_000 }: EventLoopRecorderOptions = {},
): () => void {
  if (!vitals.enabled) {
    return () => undefined;
  }

  let expected = performance.now() + RESOLUTION_MS;
  let writeAt = performance.now() + everyMs;
  let longest = 0;
  const timer = setInterval(
    safely('The event loop', () => {
      const now = performance.now();
      longest = Math.max(longest, now - expected);
      expected = now + RESOLUTION_MS;

      if (now >= writeAt) {
        vitals.record(EVENT_LOOP_DELAY, name, longest);
        longest = 0;
        writeAt = now + everyMs;
      }
    }),
    RESOLUTION_MS,
  );
  // So the process can exit when only this timer is left.
  timer.unref();

  return () => clearInterval(timer);
}
