import {
  type BeforeApplicationShutdown,
  Inject,
  Injectable,
  Logger,
  type OnApplicationBootstrap,
} from '@nestjs/common';
import { Vitals, type VitalsOptions } from './Vitals.js';
import { VITALS_OPTIONS } from './vitalsOptions.js';

const DEFAULT_FLUSH_EVERY_MS = 5_000;
const TRIM_EVERY_MS = 10 * 60_000;
const SHUTDOWN_LIMIT_MS = 3_000;

/** Bellektekileri aralıklarla yazar. Veritabanı kapalıyken uygulama etkilenmez. */
@Injectable()
export class VitalsWriter implements OnApplicationBootstrap, BeforeApplicationShutdown {
  private readonly logger = new Logger('Vitals');
  private timer?: NodeJS.Timeout;
  private writing?: Promise<void>;
  private failing = false;
  private trimmedAt = 0;

  public constructor(
    @Inject(Vitals) private readonly vitals: Vitals,
    @Inject(VITALS_OPTIONS) private readonly options: VitalsOptions,
  ) {}

  public onApplicationBootstrap(): void {
    if (this.options.enabled === false) {
      return;
    }

    this.timer = setInterval(() => void this.write(), this.options.flushEveryMs ?? DEFAULT_FLUSH_EVERY_MS);
    // Başka işi kalmayan komut, yalnız ölçüm için açık kalmasın.
    this.timer.unref();
  }

  /** Son ölçümler veritabanı bağlantısı kapanmadan yazılır; yanıt gelmezse kapanış bekletilmez. */
  public async beforeApplicationShutdown(): Promise<void> {
    if (!this.timer) {
      return;
    }

    clearInterval(this.timer);
    this.timer = undefined;
    await Promise.race([
      (async () => {
        // Süren yazma, kendisi başladıktan sonra ölçülenleri içermez.
        await this.writing;
        await this.write();
      })(),
      new Promise<void>((resolve) => setTimeout(resolve, SHUTDOWN_LIMIT_MS).unref()),
    ]);
  }

  /** Önceki yazma sürüyorsa yenisi başlamaz; yavaş veritabanında bağlantılar yazmayla dolmasın. */
  private write(): Promise<void> {
    this.writing ??= this.flushAndTrim().finally(() => {
      this.writing = undefined;
    });

    return this.writing;
  }

  private async flushAndTrim(): Promise<void> {
    try {
      const dropped = await this.vitals.flush();

      if (dropped > 0) {
        this.logger.warn(`${dropped} measurements were dropped because the buffer was full`);
      }

      if (Date.now() - this.trimmedAt >= TRIM_EVERY_MS) {
        await this.vitals.trim();
        this.trimmedAt = Date.now();
      }

      if (this.failing) {
        this.failing = false;
        this.logger.log('Measurements are being stored again');
      }
    } catch (error) {
      // Kesinti boyunca her denemede değil, başında bir kez yazılır.
      if (!this.failing) {
        this.failing = true;
        this.logger.warn(
          `Measurements are not being stored: ${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
  }
}
