import { InjectQueue } from '@nestjs/bullmq';
import { Controller, Get, NotFoundException, Param, ParseIntPipe, Post, Res } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import type { Response } from 'express';
import { setTimeout as wait } from 'node:timers/promises';
import { Repository } from 'typeorm';
import { Order } from './Order.js';
import { openSession } from './signIn.js';

/** Every address below is slow, or fails, in one particular way. */
@Controller()
export class ShopController {
  public constructor(
    @InjectRepository(Order) private readonly orders: Repository<Order>,
    @InjectQueue('reports') private readonly reports: Queue,
  ) {}

  @Get('sign-in/:name')
  public signIn(@Param('name') name: string, @Res() response: Response): void {
    const session = openSession(name);

    if (session === null) {
      throw new NotFoundException();
    }

    response.cookie('session', session, { httpOnly: true, sameSite: 'lax' }).redirect('/vitals');
  }

  /** Fast; it only shows in the number of all requests. */
  @Get('orders/:id')
  public async order(@Param('id', ParseIntPipe) id: number): Promise<Order> {
    const order = await this.orders.findOneBy({ id });

    if (!order) {
      throw new NotFoundException();
    }

    return order;
  }

  /** A slow request that no query, job or other system explains. */
  @Get('checkout/:id')
  public async checkout(): Promise<string> {
    await wait(350);

    return 'done';
  }

  /** A slow query. The customer's name is written into the SQL on purpose: the dashboard shows `?` in its place. */
  @Get('customers/:id/total')
  public async total(@Param('id', ParseIntPipe) id: number): Promise<unknown> {
    // Awaited here: once this method has returned, the stack no longer tells which file ran the query.
    const rows: unknown = await this.orders.query(
      `select sum(quantity) as total, pg_sleep(0.3)
       from orders
       where customer = 'customer-${id}@example.com'`,
    );

    return rows;
  }

  /** A slow outgoing request. The other system is this application itself, so nothing leaves your computer. */
  @Get('rates/:currency')
  public async rates(@Param('currency') currency: string): Promise<unknown> {
    const port = process.env.PORT ?? '3000';
    const address = `http://localhost:${port}/partner/ops@example.com/rates/${encodeURIComponent(currency)}`;

    return (await fetch(`${address}?api-key=secret`)).json();
  }

  @Get('partner/:account/rates/:currency')
  public async partner(): Promise<{ rate: number }> {
    await wait(400);

    return { rate: 1.1 };
  }

  /** Keeps the process busy: until it finishes nobody else is served (event loop delay). */
  @Get('invoice')
  public invoice(): number {
    const until = performance.now() + 250;
    let sum = 0;

    while (performance.now() < until) {
      sum += Math.sqrt(sum + 1);
    }

    return sum;
  }

  /** An unexpected error. */
  @Get('broken')
  public broken(): string {
    const missing = undefined as unknown as { name: string };

    return missing.name;
  }

  /** Background jobs: `monthly` is slow, `unstable` succeeds at its second attempt, `impossible` never does. */
  @Post('reports/:name')
  public async report(@Param('name') name: string): Promise<{ id?: string }> {
    const { id } = await this.reports.add(
      name,
      {},
      { attempts: 2, removeOnComplete: true, removeOnFail: 100 },
    );

    return { id };
  }
}
