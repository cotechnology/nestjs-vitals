const language = navigator.language;
const plain = new Intl.NumberFormat(language);
const unit = (name: string, digits: number) =>
  new Intl.NumberFormat(language, {
    style: 'unit',
    unit: name,
    unitDisplay: 'short',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
const seconds = unit('second', 1);
const milliseconds = unit('millisecond', 0);
const moment = new Intl.DateTimeFormat(language, {
  day: 'numeric',
  month: 'short',
  hour: '2-digit',
  minute: '2-digit',
});
const clock = new Intl.DateTimeFormat(language, { hour: '2-digit', minute: '2-digit' });
const day = new Intl.DateTimeFormat(language, { day: 'numeric', month: 'short' });

export const format = {
  number: (value: number) => plain.format(value),
  /** Milliseconds → "4.1 sec". */
  seconds: (value: number) => seconds.format(value / 1_000),
  /** Milliseconds → "310 ms"; seconds if longer than a second. */
  delay: (value: number) =>
    value < 1_000 ? milliseconds.format(Math.round(value)) : seconds.format(value / 1_000),
  moment: (value: string | number) => moment.format(new Date(value)),
  /** The label on the time axis: the day in a window longer than a day, otherwise the time of day. */
  tick: (value: number, isDaily: boolean) => (isDaily ? day : clock).format(new Date(value)),
};
