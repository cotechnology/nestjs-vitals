import { type ArgumentsHost, Catch, HttpException } from '@nestjs/common';
import { BaseExceptionFilter, HttpAdapterHost } from '@nestjs/core';
import { recordError, Vitals } from 'nestjs-vitals';

/** Counts what was not expected; a 404 or a 403 is an answer, not an error. */
@Catch()
export class ErrorFilter extends BaseExceptionFilter {
  public constructor(
    { httpAdapter }: HttpAdapterHost,
    private readonly vitals: Vitals,
  ) {
    super(httpAdapter);
  }

  public override catch(exception: unknown, host: ArgumentsHost): void {
    if (!(exception instanceof HttpException)) {
      recordError(this.vitals, exception);
    }

    super.catch(exception, host);
  }
}
