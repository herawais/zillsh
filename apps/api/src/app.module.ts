import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';
import { EngineModule } from './engine/engine.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { HealthModule } from './modules/health/health.module.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => databaseOptions(loadConfig().databaseUrl),
    }),
    EngineModule,
    AuthModule,
    HealthModule,
  ],
})
export class AppModule {}
