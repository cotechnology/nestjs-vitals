import { describe, expect, it } from 'vitest';
import { memoryStorage, normalizeSql, recordQueries, SLOW_QUERY, Vitals } from '../src/index.js';

describe('normalizeSql', () => {
  it.each([
    // strings
    [`select * from users where email = 'secret@example.com'`, 'select * from users where email = ?'],
    [`where name = 'O''secret' and id = $1`, 'where name = ? and id = $1'],
    [`where a = '' and b = 'secret'`, 'where a = ? and b = ?'],
    [`where a = 'line\nsecret'`, 'where a = ?'],
    [`where a = 'secret -- not a comment' and b = $1`, 'where a = ? and b = $1'],
    [`where a = 'secret /* not a comment' and b = $1`, 'where a = ? and b = $1'],
    [`where a = 'secret "' and "b" = 'secret "'`, 'where a = ? and "b" = ?'],
    [`where a = E'it\\'s secret' and b = $1`, 'where a = ? and b = $1'],
    [`where a = e'secret\\\\' and b = $1`, 'where a = ? and b = $1'],
    [`where a = E'it''s secret'`, 'where a = ?'],
    [`where a = 'C:\\secret\\\\' and b = $1`, 'where a = ? and b = $1'],
    [`select B'1010', X'5EC3E7', N'secret', U&'\\0073ecret' uescape '!'`, 'select ?… uescape ?'],
    [`select date'2020-01-01', interval '3 days'`, 'select date?, interval ?'],
    [`select 'secret'::text, 'secret'\n'secret'`, 'select ?::text, ?\n?'],
    [`like $1 escape '\\' and b = 'secret'`, 'like $1 escape ? and b = ?'],
    // dollar quotes
    [`select $$secret's$$, $1`, 'select ?, $1'],
    [`select $tag$secret $$ $other$ secret$tag$ from t`, 'select ? from t'],
    [`do $do$ begin perform 'secret'; end $do$`, 'do ?'],
    [`select a$1$ from t$a`, 'select a$1$ from t$a'],
    // numbers
    ['where salary > 125000 and rate = 1.5 and x = .5', 'where salary > ? and rate = ? and x = ?'],
    ['where a = -42 and b = 1e-9 and c = 0xFF and d = 1_000', 'where a = -? and b = ? and c = ? and d = ?'],
    ['select t1.col2 from schema3.t1 limit 10', 'select t1.col2 from schema3.t1 limit ?'],
    ['select a[1:2], b::numeric(10,2)', 'select a[?:?], b::numeric(?…)'],
    ['select 5-3', 'select ?-?'],
    // comments
    ['select a -- secret 42\nfrom t', 'select a \nfrom t'],
    ['select a -- secret', 'select a'],
    ["select a -- it's secret\r\nfrom t where b = 'secret'", 'select a \r\nfrom t where b = ?'],
    [`/* user='secret' */ select a`, 'select a'],
    ['select/* a /* secret */ still secret */a', 'select a'],
    [`select a /* it's */ from t where b = 'secret'`, 'select a   from t where b = ?'],
    ['select a /* secret', 'select a'],
    // names and placeholders
    [`select "it's", "a""b", "2fa", "-- no" from "T"`, `select "it's", "a""b", "2fa", "-- no" from "T"`],
    ['select $1, a, $12 from ğüş', 'select $1, a, $12 from ğüş'],
    [
      `where data @> '{"k":"secret"}' and data ? 'secret' and a #>> $1`,
      'where data @> ? and data ? ? and a #>> $1',
    ],
    ['where a is null and b = true and c <> all($1)', 'where a is null and b = true and c <> all($1)'],
  ])('%s', (sql, expected) => {
    expect(normalizeSql(sql)).toBe(expected);
    expect(normalizeSql(sql)).not.toMatch(/secret/);
  });

  it.each([
    // Closes the string or not, depending on `standard_conforming_strings`.
    [`where a = 'x\\' or b = 'secret'`, 'where a = ?…'],
    [`where a = 'x\\'' secret' and c = $1`, 'where a = ?…'],
    [`where a like 'x' escape '\\'' secret'`, 'where a like ? escape ?…'],
    // Never closes.
    [`where a = 'secret`, 'where a = ?…'],
    [`where a = E'secret\\'`, 'where a = ?…'],
    [`where a = $x$secret $$ $X$`, 'where a = ?…'],
    [`select "secret`, 'select …'],
  ])('drops the rest when it is not certain where a value ends: %s', (sql, expected) => {
    expect(normalizeSql(sql)).toBe(expected);
  });

  it('makes one query of lists that differ in length, for placeholders and for values', () => {
    expect(normalizeSql('where a = $1 and b in ($2, $3)')).toBe('where a = $1 and b in ($…)');
    expect(normalizeSql(`where b in ('x', 'y') and c in (1,-2,\n3)`)).toBe('where b in (?…) and c in (?…)');
    expect(normalizeSql(`where b in ('x','y','z') and c in (4, 5)`)).toBe('where b in (?…) and c in (?…)');
    expect(normalizeSql('where b in ($1)')).toBe('where b in ($1)');
  });

  it('gives the same text when it is applied to its own result', () => {
    const once = normalizeSql(`select a, 'x' from t where b in (1, 2) and c in ($1, $2) -- note`);

    expect(normalizeSql(once)).toBe(once);
  });

  it('never lets a marked value through, whatever it is surrounded by', () => {
    const around = [
      '',
      "''",
      ' ',
      '--',
      '/*',
      '*/',
      '"',
      '$$',
      '$a$',
      '\n',
      '0',
      'E',
      '$1',
      ',',
      ';',
      '\\\\',
    ];
    const quotes: ((text: string) => string)[] = [
      (text) => `'${text.replaceAll("'", "''")}'`,
      (text) => `E'${text.replaceAll('\\', '\\\\').replaceAll("'", "\\'")}'`,
      (text) => `$q$${text}$q$`,
    ];

    for (const before of around) {
      for (const after of around) {
        for (const quote of quotes) {
          const sql = `select a from t where b = ${quote(`${before}secret${after}`)} and c = $1`;
          expect(normalizeSql(sql)).toMatch(/^select a from t where b = \?(?: and c = \$1|…)$/);
        }
      }
    }
  });

  it('reads a very long statement in time that grows with its length only', () => {
    const rows = Array.from({ length: 50_000 }, (_, index) => `(${index}, 'secret''${index}')`).join(', ');

    for (const sql of [
      `insert into t values ${rows}`,
      `select '${"''".repeat(500_000)}'`,
      '/*'.repeat(500_000),
      '$a$ '.repeat(100_001),
      '"'.repeat(1_000_001),
      '1'.repeat(1_000_000),
    ]) {
      const started = performance.now();
      expect(normalizeSql(sql)).not.toContain('secret');
      expect(performance.now() - started).toBeLessThan(2_000);
    }
  });

  it('is what the query recorder stores', async () => {
    const vitals = new Vitals({ storage: memoryStorage() });
    recordQueries(vitals).afterQuery({
      query: `select a from t where token = 'secret' and pin = 4711 /* secret */`,
      executionTime: 2_000,
    });
    await vitals.flush();
    const rows = await vitals.top({ type: SLOW_QUERY, window: '1h', orderBy: 'count', limit: 10 });

    expect(rows.map(({ key }) => key)).toEqual([
      'test/normalizeSql.spec.ts\nselect a from t where token = ? and pin = ?',
    ]);
  });
});
