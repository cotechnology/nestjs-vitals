/**
 * Sends the same sequence of requests over and over, about eight in a second, until it is stopped or `TRAFFIC_SECONDS`
 * have passed.
 */
import { setTimeout as wait } from 'node:timers/promises';

const APP_URL = process.env.APP_URL ?? 'http://localhost:3000';
const seconds = Number(process.env.TRAFFIC_SECONDS ?? Infinity);

/** The user (null: signed out), the method and the address. */
const ROUND: readonly (readonly [user: string | null, method: string, path: string])[] = [
  ['grace', 'GET', '/orders/1'],
  ['linus', 'GET', '/orders/2'],
  ['grace', 'GET', '/checkout/15'],
  [null, 'GET', '/orders/3'],
  ['grace', 'GET', '/customers/7/total'],
  ['ada', 'GET', '/orders/4'],
  ['linus', 'POST', '/reports/daily'],
  ['grace', 'GET', '/orders/5'],
  ['linus', 'GET', '/checkout/16'],
  [null, 'GET', '/orders/6'],
  ['grace', 'POST', '/reports/monthly'],
  ['linus', 'GET', '/customers/8/total'],
  ['grace', 'GET', '/rates/EUR'],
  ['ada', 'GET', '/orders/7'],
  [null, 'GET', '/orders/999999'],
  ['linus', 'GET', '/invoice'],
  ['grace', 'POST', '/reports/unstable'],
  ['grace', 'GET', '/broken'],
  ['linus', 'POST', '/reports/impossible'],
  [null, 'GET', '/nothing-here'],
];

async function signIn(name: string): Promise<string> {
  const response = await fetch(`${APP_URL}/sign-in/${name}`, { redirect: 'manual' });

  return response.headers.get('set-cookie')?.split(';')[0] ?? '';
}

const cookies = new Map<string | null, string>([
  ['ada', await signIn('ada')],
  ['grace', await signIn('grace')],
  ['linus', await signIn('linus')],
]);
const until = Date.now() + seconds * 1_000;
let sent = 0;

while (Date.now() < until) {
  for (const [user, method, path] of ROUND) {
    // Not waited for: a slow answer should not hold up the others.
    fetch(APP_URL + path, { method, headers: { cookie: cookies.get(user) ?? '' } })
      .then((response) => response.arrayBuffer())
      .catch((error: unknown) => process.stderr.write(`${String(error)}\n`));
    sent += 1;
    await wait(125);
  }

  process.stdout.write(`${sent} requests sent\n`);
}
