import { relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const OWN_FOLDER = import.meta.dirname.replace(/[\\/]recorders$/, '');

export interface AppFrame {
  /** Path relative to the folder the process runs in. */
  readonly file: string;
  readonly line: number;
}

/** The first application line in the stack; lines of packages, of Node and of the measuring itself are skipped. */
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
