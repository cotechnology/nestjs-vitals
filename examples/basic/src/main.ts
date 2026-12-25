import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { dashboard, recordRequests, Vitals } from 'nestjs-vitals';
import { DataSource } from 'typeorm';
import { AppModule } from './AppModule.js';
import { prepareDatabase } from './sampleData.js';
import { type AppRequest, readSession, USERS } from './signIn.js';

const app = await NestFactory.create<NestExpressApplication>(AppModule);
const vitals = app.get(Vitals);
await prepareDatabase(app.get(DataSource));

// First, so that the time of everything after it is measured too.
app.use(recordRequests<AppRequest>(vitals, { userOf: ({ user }) => user?.id }));
app.use(readSession);
app.use(
  '/vitals',
  dashboard<AppRequest>(vitals, {
    // Try it: signed out, or signed in as Grace, the dashboard is closed.
    authorize: ({ user }) => user?.isAdmin === true,
    users: (ids) =>
      USERS.filter(({ id }) => ids.includes(id)).map(({ id, name }) => ({
        id,
        name,
        detail: `${name.toLowerCase()}@example.com`,
      })),
    title: 'Example shop',
  }),
);
// The last measurements are written when the process is stopped.
app.enableShutdownHooks();
await app.listen(process.env.PORT ?? 3000);
