/** One application under load, in a process of its own: `node server.js <mode>`. */
import 'reflect-metadata';
import { Controller, Get, Inject, Module, Param } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { TypeOrmModule } from '@nestjs/typeorm';
import {
  postgresStorage,
  recordEventLoop,
  recordOutgoing,
  recordQueries,
  recordRequests,
  Vitals,
  VitalsModule,
} from 'nestjs-vitals';
import type { IncomingMessage } from 'node:http';
import type { AddressInfo } from 'node:net';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { Column, DataSource, Entity, PrimaryColumn } from 'typeorm';
import type { Mode, ServerUsage } from './measured.js';

@Entity('bench_orders')
class Order {
  @PrimaryColumn({ type: 'integer' })
  public id!: number;

  @Column({ type: 'text' })
  public customer!: string;
}

@Controller()
class BenchController {
  public constructor(@Inject(DataSource) private readonly dataSource: DataSource) {}

  @Get('ping')
  public ping(): { ok: boolean } {
    return { ok: true };
  }

  @Get('orders/:id')
  public order(@Param('id') id: string): Promise<Order | null> {
    return this.dataSource.getRepository(Order).findOneBy({ id: Number(id) });
  }
}

const mode = process.argv[2] as Mode;
const database = TypeOrmModule.forRoot({
  type: 'postgres',
  url: process.env.BENCH_DATABASE_URL ?? '',
  entities: [Order],
  synchronize: false,
});

@Module({
  imports: [
    database,
    ...(mode === 'baseline'
      ? []
      : [
          VitalsModule.forRootAsync({
            inject: [DataSource],
            useFactory: (dataSource: DataSource) => ({
              storage: postgresStorage({ query: (sql, values) => dataSource.query(sql, values) }),
              enabled: mode !== 'disabled',
              slowAfterMs: mode === 'worst' ? 0 : 1_000,
            }),
          }),
        ]),
  ],
  controllers: [BenchController],
})
class BenchModule {}

const app = await NestFactory.create<NestExpressApplication>(BenchModule, { logger: ['error', 'warn'] });

if (mode !== 'baseline') {
  const vitals = app.get(Vitals);
  // The same 100 users take turns.
  let turn = 0;
  app.use(
    recordRequests<IncomingMessage>(vitals, {
      userOf: mode === 'requests' ? undefined : () => String((turn = (turn + 1) % 100)),
    }),
  );

  if (mode !== 'requests') {
    app.get(DataSource).subscribers.push(recordQueries(vitals));
    recordOutgoing(vitals);
    recordEventLoop(vitals);
  }
}

await app.listen(0, '127.0.0.1');

const delay = monitorEventLoopDelay({ resolution: 10 });
let cpu = process.cpuUsage();

process.on('message', (message) => {
  if (message === 'start') {
    globalThis.gc?.();
    delay.reset();
    delay.enable();
    cpu = process.cpuUsage();
    process.send?.('started');
  } else if (message === 'stop') {
    const { user, system } = process.cpuUsage(cpu);
    delay.disable();
    const { rss } = process.memoryUsage();
    globalThis.gc?.();
    const { heapUsed } = process.memoryUsage();
    process.send?.({
      cpuMs: (user + system) / 1_000,
      rssMb: rss / 2 ** 20,
      heapMb: heapUsed / 2 ** 20,
      eventLoopP99: Math.max(0, delay.percentile(99) / 1e6 - 10),
      eventLoopMax: Math.max(0, delay.max / 1e6 - 10),
    } satisfies ServerUsage);
  } else if (message === 'close') {
    void app.close().then(() => process.disconnect?.());
  }
});
process.send?.({ port: (app.getHttpServer().address() as AddressInfo).port });
