import { Global, Module } from '@nestjs/common';
import { Vitals, type VitalsOptions } from './Vitals.js';
import { ConfigurableModuleClass, VITALS_OPTIONS } from './vitalsOptions.js';
import { VitalsWriter } from './VitalsWriter.js';

/** Kök modülde bir kez `forRoot` ya da `forRootAsync` ile kurulur. */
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
