import { subscribe, unsubscribe } from 'node:diagnostics_channel';
import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_OUTGOING } from './measurements.js';
import { safely } from './safely.js';

export interface OutgoingRecorderOptions {
  /** Bundan uzun süren istek yavaş sayılır. */
  readonly slowAfterMs?: number;
}

/** Node'un `fetch`'inin (undici) yayımladığı istekten kullanılan alanlar; başlıklar ve gövde bilerek okunmaz. */
interface SentRequest {
  readonly method: string;
  readonly origin: string;
  readonly path: string;
}

const STARTED = 'undici:request:create';
/** Yanıtın tamamı geldi. */
const FINISHED = 'undici:request:trailers';
/** Bağlantı koptu ya da bekleyen vazgeçti (süre aşımı). */
const FAILED = 'undici:request:error';

/**
 * Uygulamanın `fetch` ile başka sistemlere attığı istekleri ölçer; `fetch`'e dokunmaz, Node'un kendi yayınını dinler.
 * Dönen işlev dinlemeyi bırakır; uygulama kapanırken çağrılır.
 */
export function recordOutgoing(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS }: OutgoingRecorderOptions = {},
): () => void {
  // İstek biterse de yarıda kalırsa da kayıt kendiliğinden silinir.
  const startedAt = new WeakMap<object, number>();
  const start = safely('An outgoing request', (message: unknown) => {
    startedAt.set(requestOf(message), performance.now());
  });
  const finish = safely('An outgoing request', (message: unknown) => {
    const request = requestOf(message);
    const started = startedAt.get(request);
    startedAt.delete(request);

    if (started !== undefined && performance.now() - started > slowAfterMs) {
      vitals.record(SLOW_OUTGOING, `${request.method} ${addressOf(request)}`, performance.now() - started);
    }
  });

  subscribe(STARTED, start);
  subscribe(FINISHED, finish);
  subscribe(FAILED, finish);

  return () => {
    unsubscribe(STARTED, start);
    unsubscribe(FINISHED, finish);
    unsubscribe(FAILED, finish);
  };
}

function requestOf(message: unknown): SentRequest {
  return (message as { request: SentRequest }).request;
}

const NUMBER_OR_UUID = /^(?:\d+|[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12})$/i;

/**
 * Sunucu ve yol. Soru işaretinden sonrası yazılmaz; anahtar ve kişisel veri taşıyabilir. Numara ve UUID `:id` olur;
 * yoksa her kayıt ayrı satır açardı.
 */
function addressOf({ origin, path }: SentRequest): string {
  const { origin: server, pathname } = new URL(path, origin);

  return (
    server +
    pathname
      .split('/')
      .map((part) => (NUMBER_OR_UUID.test(part) ? ':id' : part))
      .join('/')
  );
}
