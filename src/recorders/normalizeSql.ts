/** Stands for the part of a statement that could not be told apart from a value. */
const UNREADABLE = '…';

const WORD = /[a-z_\u0080-\uffff][\w$\u0080-\uffff]*/iy;
const PLACEHOLDER = /\$\d+/y;
const DOLLAR_TAG = /\$(?:[a-z_\u0080-\uffff][\w\u0080-\uffff]*)?\$/iy;
/** `1`, `1.5`, `.5`, `1e-9`, `0xFF`, `1_000`; whatever is stuck to a number is taken as a part of it. */
const NUMBER = /\.?\d(?:[\w.]|(?<=e)[+-](?=\d))*/iy;

/**
 * The text of a query without the values written into it: strings and numbers become `?`, comments are removed.
 * Placeholders (`$1`), names and line breaks stay. Lists of different lengths become the same text.
 *
 * It reads the text token by token with PostgreSQL's rules; it does not search for patterns, because a quote inside a
 * comment or a comment mark inside a string would mislead a search. Where the text can be read in two ways, the rest
 * of it is dropped: a query that is harder to recognise is better than a value that is stored.
 */
export function normalizeSql(sql: string): string {
  return (
    withoutValues(sql)
      .trim()
      // `in ($1, $2, …)` is the same query however many values it is called with.
      .replace(/\$\d+(?:\s*,\s*\$\d+)+/g, '$…')
      .replace(/\?(?:\s*,\s*[+-]?\?)+/g, '?…')
  );
}

function withoutValues(sql: string): string {
  let result = '';
  let at = 0;

  while (at < sql.length) {
    const word = read(WORD, sql, at);
    const prefix = stringPrefix(word, sql, at);

    if (prefix !== null || sql[at] === "'") {
      at = endOfString(sql, at + (prefix?.length ?? 0), prefix?.toLowerCase() === 'e');
      result += '?';
    } else if (word) {
      at += word.length;
      result += word;
    } else if (sql[at] === '"') {
      const end = endOfName(sql, at);
      result += end < 0 ? '' : sql.slice(at, end);
      at = end;
    } else if (sql.startsWith('--', at)) {
      at = endOfLine(sql, at);
    } else if (sql.startsWith('/*', at)) {
      at = endOfComment(sql, at);
      // `select/**/name` is two words.
      result += ' ';
    } else {
      const placeholder = read(PLACEHOLDER, sql, at);
      const tag = placeholder ? '' : read(DOLLAR_TAG, sql, at);
      const number = read(NUMBER, sql, at);

      if (tag) {
        const end = sql.indexOf(tag, at + tag.length);
        at = end < 0 ? -1 : end + tag.length;
        result += '?';
      } else if (number) {
        at += number.length;
        result += '?';
      } else {
        const text = placeholder || sql.charAt(at);
        at += text.length;
        result += text;
      }
    }

    if (at < 0) {
      return result + UNREADABLE;
    }
  }

  return result;
}

function read(pattern: RegExp, sql: string, at: number): string {
  pattern.lastIndex = at;

  return pattern.exec(sql)?.[0] ?? '';
}

/** The letters in front of `E'…'`, `B'…'`, `X'…'`, `N'…'` and `U&'…'`; null if a string does not start here. */
function stringPrefix(word: string, sql: string, at: number): string | null {
  if (/^[ebxn]$/i.test(word) && sql[at + 1] === "'") {
    return word;
  }

  return /^u$/i.test(word) && sql.startsWith("&'", at + 1) ? `${word}&` : null;
}

/** The index after the closing quote; -1 if the string does not close or it is not certain where it does. */
function endOfString(sql: string, start: number, hasEscapes: boolean): number {
  if (isEscapeClause(sql, start)) {
    return start + 3;
  }

  for (let at = start + 1; at < sql.length; at += 1) {
    if (sql[at] === '\\') {
      // Whether `\'` closes a plain string depends on a server setting (`standard_conforming_strings`).
      if (sql[at + 1] === "'" && !hasEscapes) {
        return -1;
      }

      at += 1;
    } else if (sql[at] === "'") {
      if (sql[at + 1] !== "'") {
        return at + 1;
      }

      at += 1;
    }
  }

  return -1;
}

/** `like $1 escape '\'` is common and can be read in one way only. */
function isEscapeClause(sql: string, start: number): boolean {
  return (
    sql.startsWith("'\\'", start) &&
    sql[start + 3] !== "'" &&
    /\bescape\s*$/i.test(sql.slice(Math.max(0, start - 16), start))
  );
}

function endOfName(sql: string, start: number): number {
  let at = sql.indexOf('"', start + 1);

  while (at >= 0 && sql[at + 1] === '"') {
    at = sql.indexOf('"', at + 2);
  }

  return at < 0 ? -1 : at + 1;
}

function endOfLine(sql: string, start: number): number {
  const length = sql.slice(start).search(/[\r\n]/);

  return length < 0 ? sql.length : start + length;
}

/** PostgreSQL's comments nest. */
function endOfComment(sql: string, start: number): number {
  const mark = /\/\*|\*\//g;
  mark.lastIndex = start + 2;
  let depth = 1;

  while (depth > 0) {
    const found = mark.exec(sql);

    if (!found) {
      return sql.length;
    }

    depth += found[0] === '/*' ? 1 : -1;
  }

  return mark.lastIndex;
}
