import { combine } from './RecordBuffer.js';
import type { Aggregate, TopRow, VitalsStorage } from './VitalsStorage.js';

/** For tests and for trying things out: gone when the process exits, not shared between processes. */
export function memoryStorage(): VitalsStorage {
  let rows: Aggregate[] = [];

  return {
    async store(aggregates) {
      for (const added of aggregates) {
        const index = rows.findIndex((row) => isSameBucket(row, added));
        const existing = rows[index];

        if (existing) {
          rows[index] = combine(existing, added);
        } else {
          rows.push(added);
        }
      }
    },

    async top({ bucketSeconds, from, type, orderBy, limit }) {
      const totals = new Map<string, Aggregate>();

      for (const row of rows) {
        if (row.bucketSeconds === bucketSeconds && row.type === type && row.bucket >= from) {
          const total = totals.get(row.key);
          totals.set(row.key, total ? combine(total, row) : row);
        }
      }

      return [...totals.values()]
        .map(({ key, count, sum, max, lastAt }): TopRow => ({
          key,
          count,
          sum,
          max,
          average: sum / count,
          lastAt,
        }))
        .toSorted((a, b) => b[orderBy] - a[orderBy] || compareText(a.key, b.key))
        .slice(0, limit);
    },

    async series({ bucketSeconds, from, type, keys }) {
      return rows
        .filter(
          (row) =>
            row.bucketSeconds === bucketSeconds &&
            row.type === type &&
            row.bucket >= from &&
            keys.includes(row.key),
        )
        .toSorted((a, b) => compareText(a.key, b.key) || a.bucket - b.bucket)
        .map(({ key, bucket, count, sum, max }) => ({ key, bucket, count, sum, max }));
    },

    async totals({ bucketSeconds, from, type }) {
      const totals = new Map<number, Aggregate>();

      for (const row of rows) {
        if (row.bucketSeconds === bucketSeconds && row.type === type && row.bucket >= from) {
          const total = totals.get(row.bucket);
          totals.set(row.bucket, total ? combine(total, row) : row);
        }
      }

      return [...totals.values()]
        .toSorted((a, b) => a.bucket - b.bucket)
        .map(({ bucket, count, sum, max }) => ({ bucket, count, sum, max }));
    },

    async trim(expiries) {
      rows = rows.filter(
        (row) =>
          !expiries.some(
            ({ bucketSeconds, before }) => row.bucketSeconds === bucketSeconds && row.bucket < before,
          ),
      );
    },
  };
}

function isSameBucket(a: Aggregate, b: Aggregate): boolean {
  return a.bucketSeconds === b.bucketSeconds && a.bucket === b.bucket && a.type === b.type && a.key === b.key;
}

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
