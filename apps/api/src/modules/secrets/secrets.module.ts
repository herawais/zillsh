import { Module } from '@nestjs/common';
import { loadConfig } from '../../config/config.js';
import { SecretBox } from './secret-box.js';

@Module({
  providers: [
    {
      provide: SecretBox,
      useFactory: () => new SecretBox(loadConfig().secretKey),
    },
  ],
  exports: [SecretBox],
})
export class SecretsModule {}
