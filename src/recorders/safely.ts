import { Logger } from '@nestjs/common';

/**
 * Ölçücünün hatası ölçtüğü işe geçmez: yanıt kapanırken fırlayan hata süreci, sorgu biterken fırlayan ise sorguyu
 * düşürürdü. Aynı hata her istekte yinelenmesin diye bir kez yazılır.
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
