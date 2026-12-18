import type { Vitals } from '../Vitals.js';
import { appFrame } from './appFrame.js';
import { ERROR } from './measurements.js';
import { safely } from './safely.js';

const NAME_LENGTH = 100;

/**
 * Beklenmeyen hatayı sayar; uygulama kendi hata süzgecinden çağırır. Hatanın adı ile fırladığı dosya ve satır
 * yazılır. Mesajı yazılmaz; kayıt numarası ya da kişisel veri taşıyabilir ve her biri ayrı satır açardı.
 */
export const recordError: (vitals: Vitals, error: unknown) => void = safely('An error', (vitals, error) => {
  const name = error instanceof Error ? error.name : typeof error;
  const frame = error instanceof Error ? appFrame(error.stack) : null;

  vitals.record(ERROR, `${name.slice(0, NAME_LENGTH)}\n${frame ? `${frame.file}:${frame.line}` : ''}`);
});
