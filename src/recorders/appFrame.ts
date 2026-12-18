import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWN_FOLDER = import.meta.dirname.replace(/[\\/]recorders$/, '');

export interface AppFrame {
  /** Sürecin çalıştığı klasöre göre yol. */
  readonly file: string;
  readonly line: number;
}

/** Yığındaki ilk uygulama satırı; paketlerin, Node'un ve ölçümün kendi satırları atlanır. */
export function appFrame(stack: string | undefined): AppFrame | null {
  for (const text of stack?.split('\n').slice(1) ?? []) {
    const [, location, line] = /(?:\(|at (?:async )?)([^()]+):(\d+):\d+\)?$/.exec(text) ?? [];

    if (location && !/node_modules|^node:/.test(location)) {
      const file = location.startsWith('file:') ? fileURLToPath(location) : location;

      if (!file.startsWith(OWN_FOLDER)) {
        return { file: relative(process.cwd(), file), line: Number(line) };
      }
    }
  }

  return null;
}
