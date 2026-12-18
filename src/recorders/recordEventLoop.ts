import type { Vitals } from '../Vitals.js';
import { EVENT_LOOP_DELAY } from './measurements.js';
import { safely } from './safely.js';

export interface EventLoopRecorderOptions {
  /** Aynı yere yazan süreçleri ayırır (ör. `api`, `worker`). */
  readonly name?: string;
  /** Bu sürenin en uzun takılması tek ölçüm olarak yazılır. */
  readonly everyMs?: number;
}

/** Takılma en çok bu kadar eksik ölçülür. */
const RESOLUTION_MS = 20;

/**
 * Sürecin ne kadar takıldığını ölçer: uzun bir hesap bitene kadar süreç başka hiçbir isteğe bakamaz (event loop
 * gecikmesi). Kısa aralıklı bir sayaç kurar ve ne kadar geç çalıştığına bakar. Dönen işlev ölçümü durdurur.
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
  // Yalnız bu sayaç kaldıysa süreç kapanabilsin.
  timer.unref();

  return () => clearInterval(timer);
}
