import { Logger } from '@nestjs/common';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ERROR, memoryStorage, recordError, Vitals } from '../src/index.js';

describe('recordError', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  const read = async (vitals: Vitals) => {
    await vitals.flush();

    return (await vitals.top({ type: ERROR, window: '1h', orderBy: 'count', limit: 10 })).map(
      ({ key, count }) => [key, count],
    );
  };
  const open = () => new Vitals({ storage: memoryStorage() });
  /** Aynı satırdan fırlar; mesajı her seferinde başkadır. */
  const broken = (message: string) => new TypeError(message);

  it('hatayı adıyla ve fırladığı satırla sayar; mesajı yazmaz', async () => {
    const vitals = open();
    recordError(vitals, broken('kişi 41 bulunamadı'));
    recordError(vitals, broken('kişi 42 bulunamadı'));
    const rows = await read(vitals);

    expect(rows).toEqual([[expect.stringMatching(/^TypeError\ntest[\\/]recordError\.spec\.ts:\d+$/), 2]]);
    expect(JSON.stringify(rows)).not.toContain('bulunamadı');
  });

  it('başka satırdan fırlayan aynı adlı hata ayrı satırdır', async () => {
    const vitals = open();
    recordError(vitals, broken('a'));
    recordError(vitals, new TypeError('b'));

    expect(await read(vitals)).toHaveLength(2);
  });

  it('yeri bulunamayan hatayı yalnız adıyla, hata olmayanı türüyle sayar', async () => {
    const vitals = open();
    const packaged = new RangeError('paketten');
    packaged.stack = 'RangeError: paketten\n    at run (/app/node_modules/pg/lib/client.js:10:5)';
    const bare = new Error('yığınsız');
    delete bare.stack;
    recordError(vitals, packaged);
    recordError(vitals, bare);
    recordError(vitals, 'metin fırlatıldı');
    recordError(vitals, null);

    expect(await read(vitals)).toEqual([
      ['Error\n', 1],
      ['RangeError\n', 1],
      ['object\n', 1],
      ['string\n', 1],
    ]);
  });

  it('çok uzun adı keser', async () => {
    const vitals = open();
    const error = new Error('uzun');
    error.name = 'A'.repeat(500);
    delete error.stack;
    recordError(vitals, error);

    expect(await read(vitals)).toEqual([[`${'A'.repeat(100)}\n`, 1]]);
  });

  it('sayarken çıkan hatayı çağırana yansıtmaz', () => {
    const warn = vi.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const vitals = open();
    vi.spyOn(vitals, 'record').mockImplementation(() => {
      throw new Error('beklenmeyen');
    });

    expect(() => recordError(vitals, new Error('asıl hata'))).not.toThrow();
    expect(warn).toHaveBeenCalledWith('An error could not be measured: beklenmeyen');
  });
});
