import type { DashboardData } from '../DashboardData.js';
import { h } from './dom.js';
import { format } from './format.js';

export const WINDOWS = {
  '1h': 'Last hour',
  '6h': 'Last 6 hours',
  '24h': 'Last 24 hours',
  '7d': 'Last 7 days',
} as const;
export const ORDERS = { count: 'Most frequent', longest: 'Slowest' } as const;
const USER_VIEWS = { busy: 'Most requests', slow: 'Most slow requests' } as const;

export interface View {
  window: keyof typeof WINDOWS;
  order: keyof typeof ORDERS;
  users: keyof typeof USER_VIEWS;
  /** Queries left open; so they do not close on refresh. */
  readonly opened: Set<string>;
}

type Slowness = Pick<
  DashboardData['slowRequests'][number],
  'count' | 'average' | 'longest' | 'lastAt' | 'counts'
>;

/** Option buttons; which one is selected is told with `aria-pressed`. */
export function tabs<Value extends string>(
  label: string,
  options: Readonly<Record<Value, string>>,
  selected: Value,
  onChange: (value: Value) => void,
): HTMLElement {
  return h(
    'div',
    { className: 'tabs', role: 'group', 'aria-label': label },
    ...(Object.entries(options) as [Value, string][]).map(([value, text]) => {
      const button = h('button', { type: 'button', 'aria-pressed': String(value === selected) }, text);
      button.addEventListener('click', () => onChange(value));

      return button;
    }),
  );
}

export function cards(data: DashboardData, view: View, onView: () => void): HTMLElement {
  const period = WINDOWS[view.window];
  const seconds = format.number(data.slowAfterMs / 1_000);
  // While measuring is off, an empty list does not mean "all good".
  const empty = (text: string, isGood = true) =>
    data.measuring
      ? h('p', { className: `empty${isGood ? ' is-good' : ''}` }, text)
      : h('p', { className: 'empty' }, 'No measurements.');
  const usually = ({ average, lastAt }: Slowness) =>
    `avg ${format.seconds(average)}, last ${format.moment(lastAt)}`;
  const method = (name: string, text: string) => [h('span', { className: 'badge' }, name), text];

  return h(
    'div',
    { className: 'grid' },
    timeline(data, period),
    people(data, view, period, onView, empty),
    slowList(
      'Slow requests',
      period,
      empty(`No request took longer than ${seconds} s.`),
      data.slowRequests.map((row) => ({
        ...row,
        key: `${row.method} ${row.route}`,
        heading: method(row.method, row.route),
        detail: usually(row),
      })),
      view,
    ),
    slowList(
      'Slow queries',
      period,
      empty(`No query took longer than ${seconds} s.`),
      data.slowQueries.map((row) => ({
        ...row,
        key: `q ${row.source ?? ''}\n${row.sql}`,
        heading: [row.source?.split('/').at(-1) ?? 'Unknown source'],
        detail: row.sql.replace(/\s+/g, ' ').trim(),
        more: row.source ? `${row.source}\n\n${row.sql}` : row.sql,
      })),
      view,
    ),
    slowList(
      'Slow jobs',
      period,
      empty(`No job took longer than ${seconds} s.`),
      data.slowJobs.map((row) => ({
        ...row,
        key: `${row.queue}\n${row.name}`,
        heading: [row.queue, h('span', { className: 'badge', style: 'margin-inline: 8px 0' }, row.name)],
        detail: usually(row),
      })),
      view,
    ),
    slowList(
      'Slow outgoing requests',
      period,
      empty(`No outgoing request took longer than ${seconds} s.`),
      data.slowOutgoing.map((row) => ({
        ...row,
        key: `${row.method} ${row.url}`,
        heading: method(row.method, row.url.replace(/^https?:\/\//, '')),
        detail: usually(row),
      })),
      view,
    ),
    card(
      'Errors',
      period,
      '',
      data.errors.length === 0
        ? empty('No unexpected errors.')
        : h(
            'ol',
            { className: 'rows' },
            ...data.errors.map(({ name, location, count, lastAt, counts }) =>
              h(
                'li',
                { className: 'row' },
                h(
                  'div',
                  { className: 'name', title: location ?? undefined },
                  h('p', {}, name),
                  h(
                    'p',
                    {},
                    location ? h('code', {}, location.split('/').at(-1) ?? location) : 'Unknown location',
                  ),
                ),
                bars(counts, { alerts: counts }),
                amount(format.number(count), 'times'),
                amount(format.moment(lastAt), 'last'),
              ),
            ),
          ),
    ),
    card(
      'Event loop delay',
      period,
      '',
      data.processes.length === 0
        ? h('p', { className: 'empty' }, 'No measurements.')
        : h(
            'ol',
            { className: 'rows' },
            ...data.processes.map(({ name, longest, average, delays }) =>
              h(
                'li',
                { className: 'row' },
                h('div', { className: 'name' }, h('p', {}, name)),
                bars(delays),
                amount(format.delay(average), 'average'),
                amount(format.delay(longest), 'longest'),
              ),
            ),
          ),
      h(
        'p',
        { className: 'hint' },
        'While a process is busy with a long computation it cannot serve any other request.',
      ),
    ),
    card(
      'Queues',
      period,
      'is-full',
      data.queues.length === 0
        ? empty('No job ran.', false)
        : h(
            'ol',
            { className: 'rows' },
            ...data.queues.map(({ name, finished, failed, finishedCounts, failedCounts }) =>
              h(
                'li',
                { className: 'row' },
                h('div', { className: 'name' }, h('p', {}, name)),
                bars(
                  finishedCounts.map((count, slot) => count + (failedCounts[slot] ?? 0)),
                  { alerts: failedCounts },
                ),
                amount(format.number(finished), 'finished'),
                amount(format.number(failed), 'failed', failed > 0),
              ),
            ),
          ),
    ),
  );
}

function card(
  title: string,
  period: string,
  size: string,
  ...children: readonly (Node | string)[]
): HTMLElement {
  return h(
    'section',
    { className: `card ${size}`, 'aria-label': title },
    h('header', {}, h('h2', {}, title, h('small', {}, period))),
    ...children,
  );
}

function amount(value: string, label: string, isAlert = false): HTMLElement {
  return h(
    'p',
    { className: `amount${isAlert ? ' is-alert' : ''}` },
    h('b', {}, value),
    h('span', {}, label),
  );
}

/**
 * One bar per slot; the tallest slot fills the box. The track of an empty slot is drawn too: it is not a missing
 * measurement, nothing happened.
 */
function bars(
  values: readonly number[],
  { tone = 'all', alerts }: { tone?: 'all' | 'slow'; alerts?: readonly number[] } = {},
): HTMLElement {
  const highest = Math.max(1, ...values);

  return h(
    'div',
    { className: `bars${tone === 'slow' ? ' is-slow' : ''}`, 'aria-hidden': 'true' },
    ...values.map((value, slot) =>
      h(
        'span',
        {},
        h(
          'i',
          {},
          value > 0 &&
            h('b', {
              className: (alerts?.[slot] ?? 0) > 0 ? 'is-alert' : undefined,
              style: `height: ${(value / highest) * 100}%`,
            }),
        ),
      ),
    ),
  );
}

interface SlowRow extends Slowness {
  readonly key: string;
  readonly heading: readonly (Node | string)[];
  readonly detail: string;
  /** The full text shown when opened (SQL). */
  readonly more?: string;
}

function slowList(
  title: string,
  period: string,
  empty: HTMLElement,
  rows: readonly SlowRow[],
  view: View,
): HTMLElement {
  const content = ({ heading, detail, counts, count, longest, more }: SlowRow) => [
    h(
      'div',
      { className: 'name', title: more === undefined ? detail : undefined },
      h('p', {}, ...heading),
      h('p', {}, more === undefined ? detail : h('code', {}, detail)),
    ),
    bars(counts, { tone: 'slow' }),
    amount(format.number(count), 'times'),
    amount(format.seconds(longest), 'longest'),
  ];

  return card(
    title,
    period,
    '',
    rows.length === 0
      ? empty
      : h(
          'ol',
          { className: 'rows' },
          ...rows.map((row) => {
            if (row.more === undefined) {
              return h('li', { className: 'row' }, ...content(row));
            }

            const details = h(
              'details',
              { className: 'row', open: view.opened.has(row.key) },
              h('summary', {}, ...content(row)),
              h('pre', {}, row.more),
            );
            details.addEventListener('toggle', () => {
              if (details.open) {
                view.opened.add(row.key);
              } else {
                view.opened.delete(row.key);
              }
            });

            return h('li', {}, details);
          }),
        ),
  );
}

function people(
  data: DashboardData,
  view: View,
  period: string,
  onView: () => void,
  empty: (text: string, isGood?: boolean) => HTMLElement,
): HTMLElement {
  const users = view.users === 'slow' ? data.slowUsers : data.users;
  const most = Math.max(1, ...users.map(({ requests }) => requests));

  return card(
    'Users',
    period,
    'is-narrow',
    tabs('Which users', USER_VIEWS, view.users, (value) => {
      view.users = value;
      onView();
    }),
    users.length === 0
      ? empty(
          view.users === 'slow' ? 'Nobody waited on a slow request.' : 'No signed-in requests.',
          view.users === 'slow',
        )
      : h(
          'ol',
          { className: 'rows' },
          ...users.map(({ name, detail, requests }) =>
            h(
              'li',
              { className: 'row user', style: `--share: ${(requests / most) * 100}%` },
              h('div', { className: 'name' }, h('p', {}, name), detail !== undefined && h('p', {}, detail)),
              amount(format.number(requests), view.users === 'slow' ? 'slow requests' : 'requests'),
            ),
          ),
        ),
  );
}

/** Slow requests, with the traffic of the same moment below: does the slowness come from load, or by itself. */
function timeline(data: DashboardData, period: string): HTMLElement {
  const { slots, slotSeconds } = data;
  const from = Date.parse(data.from);
  const total = {
    slowRequests: slots.reduce((sum, slot) => sum + slot.slowRequests, 0),
    requests: slots.reduce((sum, slot) => sum + slot.requests, 0),
    longest: Math.max(0, ...slots.map(({ longest }) => longest ?? 0)) || null,
  };
  const [slow, slowest, all, at] = [h('strong'), h('small'), h('strong'), h('p', { className: 'aside' })];
  const [slowBars, allBars] = [
    bars(
      slots.map(({ slowRequests }) => slowRequests),
      { tone: 'slow' },
    ),
    bars(slots.map(({ requests }) => requests)),
  ];
  const isDaily = slotSeconds * slots.length > 24 * 60 * 60;
  const timeOf = (slot: number) => format.moment(from + slot * slotSeconds * 1_000);
  const strip = h(
    'div',
    {
      className: 'strip',
      tabindex: 0,
      role: 'slider',
      'aria-label': 'Requests over time',
      'aria-valuemin': 0,
      'aria-valuemax': slots.length - 1,
    },
    slowBars,
    allBars,
  );
  let active: number | null = null;
  /** The figures show the slot the viewer is on, or the total of the window when they are on none. */
  const show = (slot: number | null) => {
    const shown = (slot === null ? undefined : slots[slot]) ?? total;
    active = slot;
    slow.textContent = format.number(shown.slowRequests);
    slowest.textContent = shown.longest === null ? '' : `longest ${format.seconds(shown.longest)}`;
    all.textContent = format.number(shown.requests);
    at.textContent = slot === null ? '' : timeOf(slot);
    strip.setAttribute('aria-valuenow', String(slot ?? slots.length - 1));
    strip.setAttribute(
      'aria-valuetext',
      slot === null
        ? `${total.slowRequests} slow of ${total.requests} requests`
        : `${timeOf(slot)}: ${shown.slowRequests} slow of ${shown.requests} requests`,
    );

    for (const group of [slowBars, allBars]) {
      [...group.children].forEach((bar, index) => bar.classList.toggle('is-active', index === slot));
    }
  };

  strip.addEventListener('pointermove', ({ clientX }) => {
    const { left, width } = strip.getBoundingClientRect();

    show(Math.min(slots.length - 1, Math.max(0, Math.floor(((clientX - left) / width) * slots.length))));
  });
  strip.addEventListener('pointerleave', () => show(null));
  strip.addEventListener('blur', () => show(null));
  strip.addEventListener('keydown', (event) => {
    const last = slots.length - 1;
    const next = {
      ArrowLeft: (active ?? slots.length) - 1,
      ArrowRight: (active ?? -1) + 1,
      Home: 0,
      End: last,
    }[event.key];

    if (event.key === 'Escape') {
      show(null);
    } else if (next !== undefined) {
      event.preventDefault();
      show(Math.min(last, Math.max(0, next)));
    }
  });
  show(null);

  return h(
    'section',
    { className: 'card is-wide', 'aria-label': 'Requests' },
    h('header', {}, h('h2', {}, 'Requests', h('small', {}, period)), at),
    h(
      'div',
      { className: 'figures' },
      h('div', { className: 'is-slow' }, h('p', {}, 'Slow'), slow, slowest),
      h('div', {}, h('p', {}, 'All'), all, h('small')),
    ),
    strip,
    h(
      'div',
      { className: 'axis', 'aria-hidden': 'true' },
      ...[0, 10, 20, 30, 40, 50].map((slot) =>
        h(
          'span',
          { style: `inset-inline-start: ${(slot / slots.length) * 100}%` },
          format.tick(from + slot * slotSeconds * 1_000, isDaily),
        ),
      ),
    ),
  );
}
