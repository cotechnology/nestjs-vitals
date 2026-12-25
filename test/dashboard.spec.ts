import { Logger } from '@nestjs/common';
import { createServer, type IncomingMessage, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboard, type DashboardOptions, memoryStorage, Vitals } from '../src/index.js';

describe('dashboard', () => {
  let vitals: Vitals;
  let server: Server | undefined;

  beforeEach(() => {
    vitals = new Vitals({ storage: memoryStorage() });
  });
  afterEach(async () => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
    await new Promise((resolve) => (server ? server.close(resolve) : resolve(undefined)));
    server = undefined;
  });

  /** What Express does with `app.use('/vitals', …)`: cuts the prefix off and writes it to `baseUrl`. */
  const open = async (options?: DashboardOptions<IncomingMessage>, view = dashboard(vitals, options)) => {
    server = createServer((request, response) => {
      if (!request.url?.startsWith('/vitals')) {
        response.writeHead(404).end('outside');

        return;
      }

      Object.assign(request, { baseUrl: '/vitals', url: request.url.slice('/vitals'.length) || '/' });
      view(request, response, () => response.writeHead(404).end('next'));
    });
    await new Promise<void>((resolve) => server?.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;

    return (path: string, init?: RequestInit) => fetch(`http://127.0.0.1:${port}/vitals${path}`, init);
  };
  const allow = { authorize: () => true };

  it('serves the page, the styles and the data; responses are not cached and no outside script can run', async () => {
    const get = await open(allow);
    const [page, styles, data] = [await get(''), await get('/styles.css'), await get('/data')];

    expect([page.status, styles.status, data.status]).toEqual([200, 200, 200]);
    expect(page.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(styles.headers.get('content-type')).toBe('text/css; charset=utf-8');
    expect(data.headers.get('content-type')).toBe('application/json; charset=utf-8');

    for (const response of [page, styles, data]) {
      expect(response.headers.get('cache-control')).toBe('private, no-store');
      expect(response.headers.get('x-content-type-options')).toBe('nosniff');
      expect(response.headers.get('content-security-policy')).toBe(
        "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; base-uri 'self'",
      );
    }

    const html = await page.text();
    // The page finds its files at both `/vitals` and `/vitals/`.
    expect(html).toContain('<base href="/vitals/" />');
    expect(html).toContain('<script type="module" src="client/main.js"></script>');
    expect(html).not.toMatch(/<script(?![^>]*\bsrc=)|\bstyle=|<style/);
    expect(await styles.text()).toContain('color-scheme: light dark');
  });

  it('gives neither the page nor the data nor a file to a user who is not allowed', async () => {
    const seen: (string | undefined)[] = [];
    const get = await open({
      authorize: (request) => {
        seen.push(request.headers.authorization);

        return Promise.resolve(request.headers.authorization === 'Bearer admin');
      },
    });

    for (const path of ['', '/data', '/styles.css']) {
      const refused = await get(path);

      expect([path, refused.status, await refused.text()]).toEqual([path, 403, 'Forbidden']);
    }

    expect((await get('/data', { headers: { authorization: 'Bearer admin' } })).status).toBe(200);
    expect(seen.at(-1)).toBe('Bearer admin');
  });

  it('is closed to everyone in every environment when not told who may see it, and says so once', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const get = await open();

    for (const environment of ['production', 'development', 'test', undefined]) {
      vi.stubEnv('NODE_ENV', environment);

      for (const path of ['', '/data', '/styles.css']) {
        const refused = await get(path);
        expect([environment, path, refused.status, await refused.text()]).toEqual([
          environment,
          path,
          403,
          'Forbidden',
        ]);
      }
    }

    expect(warn).toHaveBeenCalledExactlyOnceWith(
      'The dashboard is closed to everyone: no `authorize` was given',
    );
  });

  it('opens in development only when asked to, and nowhere else', async () => {
    const get = await open({ openInDevelopment: true });

    for (const [environment, status] of [
      ['development', 200],
      ['production', 403],
      ['staging', 403],
      ['', 403],
      [undefined, 403],
    ] as const) {
      vi.stubEnv('NODE_ENV', environment);
      expect([environment, (await get('/data')).status]).toEqual([environment, status]);
    }
  });

  it('asks `authorize` in development too when both are given', async () => {
    vi.stubEnv('NODE_ENV', 'development');
    const get = await open({ openInDevelopment: true, authorize: () => false });

    expect((await get('/data')).status).toBe(403);
  });

  it.each([1, 'yes', {}, null, undefined, Promise.resolve({ id: '7' })])(
    'takes only `true` as a yes, not %o',
    async (answer) => {
      const get = await open({ authorize: () => answer as boolean });

      expect((await get('/data')).status).toBe(403);
    },
  );

  it('does not read the measurements for a request that is refused or whose authorization fails', async () => {
    vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const top = vi.spyOn(vitals, 'top');
    const totals = vi.spyOn(vitals, 'totals');
    const get = await open({
      authorize: ({ headers }) =>
        headers.authorization ? Promise.reject(new Error('session store is down')) : Promise.resolve(false),
    });
    const [refused, failed] = [await get('/data'), await get('/data', { headers: { authorization: 'x' } })];

    expect([refused.status, await refused.text()]).toEqual([403, 'Forbidden']);
    expect([failed.status, await failed.text()]).toEqual([500, 'Internal error']);
    expect(failed.headers.get('cache-control')).toBe('private, no-store');
    expect(top).not.toHaveBeenCalled();
    expect(totals).not.toHaveBeenCalled();
  });

  it('applies the picked window and order to the data; user names come from the application and a user not found drops off', async () => {
    vitals.record('slow_request', 'GET /a', 9_000);
    vitals.record('slow_request', 'GET /b', 1_100);
    vitals.record('slow_request', 'GET /b', 1_200);
    vitals.record('user_request', '7', 5);
    vitals.record('user_request', '9', 5);
    vitals.record('user_request', '9', 5);
    vitals.record('slow_user_request', '7', 1_500);
    await vitals.flush();
    const asked: (readonly string[])[] = [];
    const get = await open({
      ...allow,
      users: (ids) => {
        asked.push(ids);

        return [{ id: '7', name: 'Ada', detail: 'ada@example.com' }];
      },
    });
    const usual = (await (await get('/data')).json()) as Record<string, unknown>;
    const longest = (await (await get('/data?window=1h&order=longest')).json()) as typeof usual;

    expect(usual).toMatchObject({
      measuring: true,
      slotSeconds: 24 * 60,
      slowRequests: [{ route: '/b', count: 2 }, { route: '/a' }],
      users: [{ id: '7', name: 'Ada', detail: 'ada@example.com', requests: 1 }],
      slowUsers: [{ id: '7', name: 'Ada', requests: 1 }],
    });
    expect(usual.users).toHaveLength(1);
    expect(typeof usual.from).toBe('string');
    expect(longest).toMatchObject({ slotSeconds: 60, slowRequests: [{ route: '/a' }, { route: '/b' }] });
    expect(asked.slice(0, 2)).toEqual([['9', '7'], ['7']]);
  });

  it('shows the ids of users when their names cannot be asked for', async () => {
    vitals.record('user_request', '7', 5);
    await vitals.flush();
    const get = await open(allow);

    expect(await (await get('/data')).json()).toMatchObject({ users: [{ id: '7', name: '7', requests: 1 }] });
  });

  it('returns 400 for a window or order it does not know', async () => {
    const get = await open(allow);

    for (const query of ['window=9h', 'window=', 'window=__proto__', 'order=max', 'order=count%3Bdrop']) {
      const refused = await get(`/data?${query}`);

      expect([query, refused.status, await refused.json()]).toEqual([query, 400, { error: 'invalid' }]);
    }
  });

  it('leaves a request to an address that is not its own, and a write request, to the application', async () => {
    const get = await open(allow);

    for (const path of [
      '/other',
      '/data/x',
      '/client/unknown.js',
      '/client/..%2Fdashboard.js',
      '/client/main.js.map',
    ]) {
      expect([path, await (await get(path)).text()]).toEqual([path, 'next']);
    }

    expect(await (await get('/data', { method: 'POST' })).text()).toBe('next');
    expect((await get('', { method: 'HEAD' })).status).toBe(200);
  });

  it('does not let the title into the page as HTML', async () => {
    const get = await open({ ...allow, title: '"><script>alert(1)</script>' });
    const html = await (await get('')).text();

    expect(html).not.toContain('<script>alert');
    expect(html).toContain('<title>&#34;&#62;&#60;script&#62;alert(1)&#60;/script&#62;</title>');
  });

  it('returns 500 for a dashboard error; the detail goes to the log, not to the response', async () => {
    const logged = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
    const get = await open({
      authorize: () => {
        throw new Error('secret detail');
      },
    });
    const failed = await get('/data');

    expect([failed.status, await failed.text()]).toEqual([500, 'Internal error']);
    expect(logged).toHaveBeenCalledWith('secret detail');
  });

  it('the built package serves the dashboard scripts', async () => {
    // The scripts exist only after a build; what gets published is the built form too.
    const built = await import('../dist/index.js');
    const empty = new built.Vitals({ storage: built.memoryStorage() });
    const get = await open(
      undefined,
      built.dashboard(empty, { authorize: ({ headers }) => headers.cookie === 'in' }),
    );
    const refused = await get('/client/main.js');

    expect([refused.status, await refused.text()]).toEqual([403, 'Forbidden']);

    for (const name of ['main', 'render', 'dom', 'format']) {
      const script = await get(`/client/${name}.js`, { headers: { cookie: 'in' } });

      expect([name, script.status, script.headers.get('content-type')]).toEqual([
        name,
        200,
        'text/javascript; charset=utf-8',
      ]);
      // So the browser can resolve the `import`s: only files in the same folder.
      expect((await script.text()).match(/from '([^']+)'/g) ?? []).toSatisfy((imports: string[]) =>
        imports.every((line) => /from '\.\/[a-z]+\.js'/.test(line)),
      );
    }
  });
});
