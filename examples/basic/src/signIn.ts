import type { NextFunction, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';

export interface User {
  readonly id: string;
  readonly name: string;
  readonly isAdmin: boolean;
}

export interface AppRequest extends Request {
  user?: User;
}

export const USERS: readonly User[] = [
  { id: '1', name: 'Ada', isAdmin: true },
  { id: '2', name: 'Grace', isAdmin: false },
  { id: '3', name: 'Linus', isAdmin: false },
];

const sessions = new Map<string, User>();

/** For the example only: it asks for no password. In your application this is your own sign-in. */
export function openSession(name: string): string | null {
  const user = USERS.find((one) => one.name.toLowerCase() === name.toLowerCase());

  if (!user) {
    return null;
  }

  const session = randomUUID();
  sessions.set(session, user);

  return session;
}

/** Puts the user on the request; both `userOf` and the dashboard's `authorize` read it from there. */
export function readSession(request: AppRequest, _response: Response, next: NextFunction): void {
  const session = /(?:^|;\s*)session=([\w-]+)/.exec(request.headers.cookie ?? '')?.[1];
  request.user = session === undefined ? undefined : sessions.get(session);
  next();
}
