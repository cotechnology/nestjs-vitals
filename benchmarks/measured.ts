/** What the benchmark's processes tell each other. */

export const MODES = {
  baseline: 'Without Vitals',
  disabled: 'Installed, `enabled: false`',
  requests: 'Request recorder',
  all: 'All recorders',
  worst: 'All recorders, everything counts as slow',
} as const;
export type Mode = keyof typeof MODES;

/** The address and what it does. */
export const ROUTES = {
  '/ping': 'Returns a small object',
  '/orders/42': 'Reads one row through TypeORM',
} as const;
export type Route = keyof typeof ROUTES;

export interface ServerUsage {
  readonly cpuMs: number;
  readonly rssMb: number;
  /** Still in use after a forced garbage collection: what the application holds on to. */
  readonly heapMb: number;
  /** Milliseconds; the timer's own resolution (10 ms) is already subtracted. */
  readonly eventLoopP99: number;
  readonly eventLoopMax: number;
}

export interface Load {
  readonly requests: number;
  readonly seconds: number;
  readonly p50: number;
  readonly p95: number;
  readonly p99: number;
}

export function quantile(sorted: ArrayLike<number>, part: number): number {
  return sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * part))] ?? 0;
}

export function median(values: readonly number[]): number {
  return quantile(
    values.toSorted((a, b) => a - b),
    0.5,
  );
}
