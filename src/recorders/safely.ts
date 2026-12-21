import { Logger } from '@nestjs/common';

/**
 * A recorder's error does not reach the work it measures: an error thrown while the response closes would bring down
 * the process, and one thrown as a query finishes would fail the query. It is logged once so the same error does not
 * repeat on every request.
 */
export function safely<Input extends unknown[]>(name: string, measure: (...input: Input) => void) {
  let reported = false;

  return (...input: Input): void => {
    try {
      measure(...input);
    } catch (error) {
      if (!reported) {
        reported = true;
        new Logger('Vitals').warn(
          `${name} could not be measured: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  };
}
