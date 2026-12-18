import type { IncomingMessage, ServerResponse } from 'node:http';
import type { Vitals } from '../Vitals.js';
import { DEFAULT_SLOW_AFTER_MS, SLOW_REQUEST, SLOW_USER_REQUEST, USER_REQUEST } from './measurements.js';
import { safely } from './safely.js';

export interface RequestRecorderOptions<Request> {
  /** Bundan uzun süren istek yavaş sayılır. */
  readonly slowAfterMs?: number;
  /** İsteği yapan kişinin numarası; boş dönerse istek kimseye yazılmaz. İstek bittikten sonra çağrılır. */
  readonly userOf?: (request: Request) => string | undefined;
}

/** Express ara katmanı. Öbürlerinden önce eklenir; yoksa onların süresi ölçülmez. */
export function recordRequests<Request extends IncomingMessage>(
  vitals: Vitals,
  { slowAfterMs = DEFAULT_SLOW_AFTER_MS, userOf }: RequestRecorderOptions<Request> = {},
): (request: Request, response: ServerResponse, next: () => void) => void {
  const measure = safely('A request', (request: Request, response: ServerResponse, startedAt: number) => {
    const route = routeOf(request);

    // Adresi olmayan istek (404) her seferinde yeni bir satır açardı. Sürekli bağlantıyı da kişi değil ekran açar.
    if (route === undefined || isStream(request, response)) {
      return;
    }

    const duration = performance.now() - startedAt;
    const isSlow = duration > slowAfterMs;

    if (isSlow) {
      vitals.record(SLOW_REQUEST, `${request.method} ${route}`, duration);
    }

    const user = userOf?.(request);

    if (user !== undefined) {
      vitals.record(USER_REQUEST, user, duration);

      // Yavaşlığı kimin yaşadığı: en çok istek yapan, en çok bekleyen olmayabilir.
      if (isSlow) {
        vitals.record(SLOW_USER_REQUEST, user, duration);
      }
    }
  });

  return (request, response, next) => {
    const startedAt = performance.now();
    // `finish` değil: beklemekten vazgeçip sayfayı kapatan kişinin isteği de yavaştır.
    response.once('close', () => measure(request, response, startedAt));
    next();
  };
}

/** Gerçek adres değil kalıbı (`/orders/:id`): her kayıt ayrı satır olmaz, adresteki kişisel veri yazılmaz. */
function routeOf(request: IncomingMessage): string | undefined {
  const { route } = request as { route?: { path?: unknown } };

  return typeof route?.path === 'string' ? route.path : undefined;
}

/**
 * Sunucudan sürekli haber alan bağlantı (SSE) bilerek açık durur. NestJS yanıtın türünü `writeHead` ile yazar ve o
 * değer `getHeader` ile okunamaz; bu yüzden isteğe de bakılır, tarayıcı bu bağlantıyı hep bu başlıkla açar.
 */
function isStream(request: IncomingMessage, response: ServerResponse): boolean {
  return [request.headers.accept, response.getHeader('content-type')].some((type) =>
    String(type).startsWith('text/event-stream'),
  );
}
