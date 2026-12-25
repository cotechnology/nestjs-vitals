import { Logger } from '@nestjs/common';
import { readdirSync, readFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { summarize, type UserSummary } from '../summarize.js';
import type { Vitals } from '../Vitals.js';
import { type VitalsWindow, WINDOWS } from '../windows.js';
import type { DashboardData, DashboardUser } from './DashboardData.js';
import { page } from './page.js';
import { styles } from './styles.js';

export interface DashboardOptions<Request> {
  /**
   * Who may see the dashboard; only `true` opens it. If omitted, the dashboard is closed to everyone, in every
   * environment. The measurements cover all users; it should be open to administrators only.
   */
  readonly authorize?: (request: Request) => boolean | Promise<boolean>;
  /**
   * Opens the dashboard to everyone while `NODE_ENV` is exactly `development`; a server where it was forgotten stays
   * closed. Not looked at when `authorize` is given.
   */
  readonly openInDevelopment?: boolean;
  /** Names for the user ids. If omitted, the id is shown; a user that is not returned drops off the list. */
  readonly users?: (
    ids: readonly string[],
  ) => readonly Omit<DashboardUser, 'requests'>[] | Promise<readonly Omit<DashboardUser, 'requests'>[]>;
  readonly title?: string;
}

const ORDERS = ['count', 'longest'] as const;
const SCRIPT = 'text/javascript; charset=utf-8';

/**
 * The ready-made dashboard of the measurements; it is an Express middleware:
 * `app.use('/vitals', dashboard(app.get(Vitals), { authorize }))`. It does not record its own requests.
 */
export function dashboard<Request extends IncomingMessage>(
  vitals: Vitals,
  { authorize, openInDevelopment = false, users, title = 'Vitals' }: DashboardOptions<Request> = {},
): (request: Request, response: ServerResponse, next: () => void) => void {
  const logger = new Logger('Vitals');
  const scripts = clientScripts();
  const allowed = async (request: Request): Promise<boolean> =>
    authorize
      ? // Without types, a forgotten comparison may return an object; only `true` is a yes.
        (await authorize(request)) === true
      : openInDevelopment && process.env.NODE_ENV === 'development';
  const named = async (rows: readonly UserSummary[]): Promise<DashboardUser[]> => {
    if (!users) {
      return rows.map((row) => ({ ...row, name: row.id }));
    }

    const found = new Map((await users(rows.map(({ id }) => id))).map((user) => [user.id, user]));

    return rows.flatMap((row) => {
      const user = found.get(row.id);

      return user ? [{ ...user, requests: row.requests }] : [];
    });
  };
  const data = async (query: URLSearchParams): Promise<DashboardData | null> => {
    const window = query.get('window') ?? '24h';
    const order = ORDERS.find((value) => value === (query.get('order') ?? 'count'));

    if (!Object.hasOwn(WINDOWS, window) || !order) {
      return null;
    }

    const summary = await summarize(vitals, { window: window as VitalsWindow, order });

    // Dates turn into strings when written to JSON.
    return {
      ...summary,
      users: await named(summary.users),
      slowUsers: await named(summary.slowUsers),
    } as unknown as DashboardData;
  };
  const answer = async (request: Request, response: ServerResponse, next: () => void) => {
    const { pathname, searchParams } = new URL(request.url ?? '/', 'http://localhost');
    const script = /^\/client\/([a-z]+\.js)$/.exec(pathname)?.[1];
    const body =
      pathname === '/' || pathname === ''
        ? 'page'
        : pathname === '/styles.css'
          ? 'styles'
          : pathname === '/data'
            ? 'data'
            : script !== undefined && scripts.has(script)
              ? 'script'
              : null;

    if (body === null || (request.method !== 'GET' && request.method !== 'HEAD')) {
      next();

      return;
    }

    const send = (status: number, type: string, content: string) => {
      response.writeHead(status, {
        'content-type': type,
        // The measurements are private; they should not stay in a cache along the way.
        'cache-control': 'private, no-store',
        'x-content-type-options': 'nosniff',
        'content-security-policy':
          "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'self'",
      });
      response.end(request.method === 'HEAD' ? undefined : content);
    };

    if (!(await allowed(request))) {
      send(403, 'text/plain; charset=utf-8', 'Forbidden');
    } else if (body === 'page') {
      send(200, 'text/html; charset=utf-8', page(title, (request as { baseUrl?: string }).baseUrl ?? ''));
    } else if (body === 'styles') {
      send(200, 'text/css; charset=utf-8', styles);
    } else if (body === 'script') {
      send(200, SCRIPT, scripts.get(script ?? '') ?? '');
    } else {
      const found = await data(searchParams);

      send(
        found ? 200 : 400,
        'application/json; charset=utf-8',
        JSON.stringify(found ?? { error: 'invalid' }),
      );
    }
  };

  if (!authorize && !openInDevelopment) {
    logger.warn('The dashboard is closed to everyone: no `authorize` was given');
  }

  return (request, response, next) => {
    answer(request, response, next).catch((error: unknown) => {
      // The dashboard's error does not reach the application; the detail goes only to the log.
      logger.error(error instanceof Error ? error.message : String(error));

      if (!response.headersSent) {
        response.writeHead(500, {
          'content-type': 'text/plain; charset=utf-8',
          'cache-control': 'private, no-store',
        });
      }

      response.end('Internal error');
    });
  };
}

/** The dashboard's compiled scripts; only the names found here are served. */
function clientScripts(): ReadonlyMap<string, string> {
  const folder = join(import.meta.dirname, 'client');

  return new Map(
    readdirSync(folder)
      .filter((name) => /^[a-z]+\.js$/.test(name))
      .map((name) => [name, readFileSync(join(folder, name), 'utf8')]),
  );
}
