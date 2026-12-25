import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { APP_FILTER } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { postgresStorage, VitalsModule } from 'nestjs-vitals';
import { DataSource } from 'typeorm';
import { ErrorFilter } from './ErrorFilter.js';
import { Order } from './Order.js';
import { ProcessRecorders } from './ProcessRecorders.js';
import { ReportWorker } from './ReportWorker.js';
import { ShopController } from './ShopController.js';

// By default the disposable servers of the repository's own `compose.yaml`.
const DATABASE_URL = process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:55432/postgres';
const REDIS_URL = new URL(process.env.REDIS_URL ?? 'redis://localhost:56379');

@Module({
  imports: [
    TypeOrmModule.forRoot({ type: 'postgres', url: DATABASE_URL, entities: [Order], synchronize: false }),
    TypeOrmModule.forFeature([Order]),
    BullModule.forRoot({ connection: { host: REDIS_URL.hostname, port: Number(REDIS_URL.port || 6379) } }),
    BullModule.registerQueue({ name: 'reports' }),
    VitalsModule.forRootAsync({
      inject: [DataSource],
      useFactory: (dataSource: DataSource) => ({
        storage: postgresStorage({ query: (sql, values) => dataSource.query(sql, values) }),
        enabled: process.env.VITALS_ENABLED !== 'false',
        // Low, so that the example does not have to keep you waiting. The default is 1000.
        slowAfterMs: 200,
        flushEveryMs: 2_000,
      }),
    }),
  ],
  controllers: [ShopController],
  providers: [ReportWorker, ProcessRecorders, { provide: APP_FILTER, useClass: ErrorFilter }],
})
export class AppModule {}
