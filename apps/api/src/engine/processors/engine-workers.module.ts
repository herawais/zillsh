import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { MonitoringModule } from '../../modules/monitoring/monitoring.module.js';
import { SecretsModule } from '../../modules/secrets/secrets.module.js';
import { Run, Server } from '../../modules/servers/entities.js';
import { EngineModule } from '../engine.module.js';
import { MetricsCollector } from '../metrics/metrics-collector.js';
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
    MonitoringModule,
  ],
  providers: [EngineProcessor, ServerBootstrap, StaleRuns, MetricsCollector],
  exports: [ServerBootstrap, StaleRuns, MetricsCollector],
})
export class EngineWorkersModule {}
