import {
  Controller,
  type ExecutionContext,
  ForbiddenException,
  Get,
  Logger,
  Module,
  Param,
  Post,
  Sse,
  UseGuards,
} from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import type { IncomingMessage, Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { of } from 'rxjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  dashboard,
  type DashboardData,
  memoryStorage,
  recordRequests,
  REQUEST,
  SLOW_REQUEST,
  SLOW_USER_REQUEST,
  USER_REQUEST,
  Vitals,
  VitalsModule,
  type VitalsStorage,
} from '../../src/index.js';

interface AppRequest extends IncomingMessage {
  user?: string;
}

const SLOW_AFTER_MS = 40;
const SLOW_MS = 80;
const wait = (milliseconds: number) => new Promise((resolve) => setTimeout(resolve, milliseconds));

const denyAll = {
  canActivate: (_context: ExecutionContext): boolean => {
    throw new ForbiddenException();
  },
};

@Controller('orders')
class OrderController {
  @Get('slow/:id')
  public async slow(): Promise<string> {
    await wait(SLOW_MS);

    return 'slow';
  }

  @Get('broken')
  public broken(): never {
    throw new Error('unexpected');
  }

  @Get('closed')
  @UseGuards(denyAll)
  public closed(): string {
    return 'never';
  }

  @Sse('events')
  public events() {
    return of({ data: 'one' });
  }

  @Get(':id')
  public one(@Param('id') id: string): { id: string } {
    return { id };
  }

  @Post()
  public create(): string {
    return 'created';
  }
}

describe('NestJS with Express', () => {
  let app: NestExpressApplication;
  let vitals: Vitals;
  let storage: VitalsStorage;
  let url: string;

  beforeEach(async () => {
    storage = memoryStorage();

    @Module({
      imports: [VitalsModule.forRoot({ storage, slowAfterMs: SLOW_AFTER_MS, flushEveryMs: 60_000 })],
      controllers: [OrderController],
    })
    class AppModule {}

    app = await NestFactory.create<NestExpressApplication>(AppModule, { logger: false });
    vitals = app.get(Vitals);
    app.use(recordRequests<AppRequest>(vitals, { userOf: ({ user }) => user }));
    app.use((request: AppRequest, _response: unknown, next: () => void) => {
      request.user = request.headers['x-user'] as string | undefined;
      next();
    });
    app.use(
      '/vitals',
      dashboard<AppRequest>(vitals, {
        authorize: async ({ user }) => (await Promise.resolve(user)) === 'admin',
      }),
    );
    app.setGlobalPrefix('api/v1');
    await app.listen(0, '127.0.0.1');
    url = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  });

  afterEach(async () => {
    // So that a connection the client left open does not hold the shutdown up.
    (app.getHttpServer() as Server).closeAllConnections();
    await app.close();
    vi.restoreAllMocks();
  });

  const call = async (path: string, init?: RequestInit) => {
    const response = await fetch(url + path, init);

    return { status: response.status, text: await response.text() };
  };
  const stored = async (type: string) =>
    (await vitals.top({ type, window: '1h', orderBy: 'count', limit: 50 })).map(({ key, count }) => [
      key,
      count,
    ]);
  /** The server notices the end of a response a moment after the client does. */
  const read = async (type: string) => {
    await wait(20);
    await vitals.flush();

    return stored(type);
  };

  it('counts signed-in and anonymous requests alike; users are a separate measurement', async () => {
    await call('/api/v1/orders/1');
    await call('/api/v1/orders/2?token=secret', { headers: { 'x-user': '7' } });
    await call('/api/v1/orders', { method: 'POST' });

    expect(await read(REQUEST)).toEqual([['all', 3]]);
    expect(await read(USER_REQUEST)).toEqual([['7', 1]]);
    expect(await read(SLOW_REQUEST)).toEqual([]);
  });

  it('stores a slow request with the pattern Nest registered, prefix included', async () => {
    await Promise.all([
      call('/api/v1/orders/slow/15?token=secret'),
      call('/api/v1/orders/slow/ayse@example.com', { headers: { 'x-user': '7' } }),
    ]);

    expect(await read(SLOW_REQUEST)).toEqual([['GET /api/v1/orders/slow/:id', 2]]);
    expect(await read(SLOW_USER_REQUEST)).toEqual([['7', 1]]);
    expect(await read(REQUEST)).toEqual([['all', 2]]);
  });

  it('counts a request that a guard refused or that failed; it reached a route', async () => {
    expect((await call('/api/v1/orders/closed')).status).toBe(403);
    expect((await call('/api/v1/orders/broken')).status).toBe(500);

    expect(await read(REQUEST)).toEqual([['all', 2]]);
  });

  it('counts neither an unknown address, nor an event stream, nor the dashboard itself', async () => {
    expect((await call('/api/v1/unknown')).status).toBe(404);
    expect(await read(REQUEST)).toEqual([]);
    expect(
      (await call('/api/v1/orders/events', { headers: { accept: 'text/event-stream' } })).text,
    ).toContain('data: one');
    expect((await call('/vitals/data', { headers: { 'x-user': 'admin' } })).status).toBe(200);
    expect((await call('/vitals')).status).toBe(403);

    expect(await read(REQUEST)).toEqual([]);
    expect(await read(USER_REQUEST)).toEqual([]);
  });

  it('counts a slow request whose client gave up', async () => {
    await expect(
      fetch(`${url}/api/v1/orders/slow/1`, { signal: AbortSignal.timeout(SLOW_AFTER_MS + 20) }),
    ).rejects.toThrow();

    expect(await read(SLOW_REQUEST)).toEqual([['GET /api/v1/orders/slow/:id', 1]]);
    expect(await read(REQUEST)).toEqual([['all', 1]]);
  });

  it('serves the dashboard to whom the application allows, and nothing of it to anyone else', async () => {
    await call('/api/v1/orders/slow/1');
    await read(REQUEST);

    for (const path of ['/vitals', '/vitals/', '/vitals/data', '/vitals/styles.css']) {
      expect([path, await call(path)]).toEqual([path, { status: 403, text: 'Forbidden' }]);
      expect([path, (await call(path, { headers: { 'x-user': '7' } })).status]).toEqual([path, 403]);
    }

    const headers = { 'x-user': 'admin' };
    expect((await call('/vitals', { headers })).text).toContain('<base href="/vitals/" />');
    const data = JSON.parse((await call('/vitals/data?window=1h', { headers })).text) as DashboardData;
    expect(data.slowRequests).toMatchObject([{ method: 'GET', route: '/api/v1/orders/slow/:id', count: 1 }]);
    expect(data.slots.at(-1)?.requests).toBe(1);
  });

  it('stores a request that was still running when the shutdown started', async () => {
    const running = call('/api/v1/orders/slow/1');
    await wait(20);
    await app.close();

    expect((await running).status).toBe(200);
    expect(await stored(SLOW_REQUEST)).toEqual([['GET /api/v1/orders/slow/:id', 1]]);
    expect(await stored(REQUEST)).toEqual([['all', 1]]);
  });

  it('answers requests and shuts down while the storage is failing', async () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    vi.spyOn(storage, 'store').mockRejectedValue(new Error('connection refused'));

    expect((await call('/api/v1/orders/1')).status).toBe(200);
    await app.close();
    expect(warn).toHaveBeenCalledExactlyOnceWith('Measurements are not being stored: connection refused');
  });
});
