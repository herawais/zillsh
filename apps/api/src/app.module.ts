import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => databaseOptions(loadConfig().databaseUrl),
    }),
    HealthModule,
  ],
})
export class AppModule {}
