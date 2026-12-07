import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { SecretsModule } from '../../modules/secrets/secrets.module.js';
import { Run, Server } from '../../modules/servers/entities.js';
import { EngineModule } from '../engine.module.js';
import { EngineProcessor } from './engine.processor.js';
import { ServerBootstrap } from './server-bootstrap.js';
import { StaleRuns } from './stale-runs.js';

/**
 * Job processing and the startup sweep. AppModule loads this only when
 * ZILL_ENGINE_WORKERS is not "false" (see workersEnabled()).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([Server, Run]),
    EngineModule,
    SecretsModule,
  ],
  providers: [EngineProcessor, ServerBootstrap, StaleRuns],
  exports: [ServerBootstrap, StaleRuns],
})
export class EngineWorkersModule {}
