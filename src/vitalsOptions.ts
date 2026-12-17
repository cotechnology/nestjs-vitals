import { ConfigurableModuleBuilder } from '@nestjs/common';
import type { VitalsOptions } from './Vitals.js';

export const { ConfigurableModuleClass, MODULE_OPTIONS_TOKEN: VITALS_OPTIONS } =
  new ConfigurableModuleBuilder<VitalsOptions>().setClassMethodName('forRoot').build();
