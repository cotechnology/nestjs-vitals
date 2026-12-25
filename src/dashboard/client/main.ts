import type { DashboardData } from '../DashboardData.js';
import { h, present } from './dom.js';
import { format } from './format.js';
import { cards, ORDERS, tabs, type View, WINDOWS } from './render.js';

/** Does not refresh in a background tab. */
const REFRESH_MS = 60_000;
const NOTE =
  'Each list shows at most 10 rows. “All” counts every request that matched a route. A failed job is one that used up all its attempts. Values in queries, job data and error messages are never stored. This page refreshes every minute.';

const app = document.querySelector<HTMLElement>('#app');
const search = new URLSearchParams(location.search);
const pick = <Value extends string>(
  options: Readonly<Record<Value, string>>,
  value: string | null,
  fallback: Value,
) => (value !== null && Object.hasOwn(options, value) ? (value as Value) : fallback);
const view: View = {
  window: pick(WINDOWS, search.get('window'), '24h'),
  order: pick(ORDERS, search.get('order'), 'count'),
  users: 'busy',
  opened: new Set(),
};
let data: DashboardData | null = null;
let failed = false;
let refused = false;
let loadedAt = 0;

function draw(): void {
  if (!app) {
    return;
  }

  const change = <Key extends 'window' | 'order'>(key: Key, value: View[Key]) => {
    view[key] = value;
    history.replaceState(null, '', `?window=${view.window}&order=${view.order}`);
    void load();
  };

  app.replaceChildren(
    ...present([
      h(
        'div',
        { className: 'top' },
        h('h1', {}, app.dataset.title ?? 'Vitals'),
        h(
          'div',
          { className: 'controls' },
          tabs('Period', WINDOWS, view.window, (value) => change('window', value)),
          tabs('Order', ORDERS, view.order, (value) => change('order', value)),
        ),
        data &&
          h(
            'p',
            { className: 'hint' },
            `Anything slower than ${format.number(data.slowAfterMs / 1_000)} s counts as slow.`,
          ),
      ),
      // If the refresh failed, the values at hand are stale; the viewer should know.
      failed &&
        h(
          'p',
          { className: 'notice is-danger', role: 'alert' },
          refused
            ? 'You are not allowed to see the measurements.'
            : 'Could not load the measurements. Retrying…',
        ),
      data?.measuring === false &&
        h('p', { className: 'notice' }, 'Measuring is turned off. What you see was recorded before that.'),
      data ? cards(data, view, draw) : !failed && h('p', { className: 'loading' }, 'Loading…'),
      h('p', { className: 'note' }, NOTE),
    ]),
  );
}

async function load(): Promise<void> {
  app?.setAttribute('aria-busy', 'true');

  try {
    const response = await fetch(`data?window=${view.window}&order=${view.order}`, {
      headers: { accept: 'application/json' },
    });

    refused = response.status === 401 || response.status === 403;

    if (refused) {
      // The viewer may have been signed out while the page was open; what is on the screen goes too.
      data = null;
    }

    if (!response.ok) {
      throw new Error(String(response.status));
    }

    data = (await response.json()) as DashboardData;
    failed = false;
  } catch {
    failed = true;
  }

  loadedAt = Date.now();
  app?.removeAttribute('aria-busy');
  draw();
}

setInterval(() => {
  if (document.visibilityState === 'visible') {
    void load();
  }
}, REFRESH_MS);
// A tab that went stale while waiting in the background refreshes as soon as it comes to the front.
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'visible' && Date.now() - loadedAt > REFRESH_MS) {
    void load();
  }
});
draw();
void load();
