import type { Vitals } from '../Vitals.js';
import { appFrame } from './appFrame.js';
import { ERROR } from './measurements.js';
import { safely } from './safely.js';

const NAME_LENGTH = 100;

/**
 * Counts an unexpected error; the application calls it from its own exception filter. The error's name and the file
 * and line it was thrown from are stored. Its message is not; it may carry a record id or personal data, and each
 * one would open a separate row.
 */
export const recordError: (vitals: Vitals, error: unknown) => void = safely('An error', (vitals, error) => {
  const name = error instanceof Error ? error.name : typeof error;
  const frame = error instanceof Error ? appFrame(error.stack) : null;

  vitals.record(ERROR, `${name.slice(0, NAME_LENGTH)}\n${frame ? `${frame.file}:${frame.line}` : ''}`);
});
