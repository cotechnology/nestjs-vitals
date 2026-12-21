import { Global, Module } from '@nestjs/common';
import { Vitals, type VitalsOptions } from './Vitals.js';
import { ConfigurableModuleClass, VITALS_OPTIONS } from './vitalsOptions.js';
import { VitalsWriter } from './VitalsWriter.js';

/** Set up once in the root module with `forRoot` or `forRootAsync`. */
@Global()
@Module({
  providers: [
    {
      provide: Vitals,
      inject: [VITALS_OPTIONS],
      useFactory: (options: VitalsOptions) => new Vitals(options),
    },
    VitalsWriter,
  ],
  exports: [Vitals],
})
export class VitalsModule extends ConfigurableModuleClass {}
