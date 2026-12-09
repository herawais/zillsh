import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityModule } from '../../modules/activity/activity.module.js';
import { BackupsModule } from '../../modules/backups/backups.module.js';
import { Backup, BackupStorage } from '../../modules/backups/entities.js';
import { MonitoringModule } from '../../modules/monitoring/monitoring.module.js';
import { SecretsModule } from '../../modules/secrets/secrets.module.js';
import {
  Branch,
  Build,
  Instance,
  Project,
} from '../../modules/projects/entities.js';
import { Run, Server } from '../../modules/servers/entities.js';
import { EngineModule } from '../engine.module.js';
import { MetricsCollector } from '../metrics/metrics-collector.js';
import { EngineProcessor } from './engine.processor.js';
import {
  BackupSchedule,
  InstanceBackup,
  InstanceRestore,
} from './backup-jobs.js';
import {
  InstanceConfigure,
  InstanceDeploy,
  InstanceRemove,
} from './instance-jobs.js';
import { PlaybookRuns } from './playbook-runs.js';
import { ServerBootstrap } from './server-bootstrap.js';
import { StaleRuns } from './stale-runs.js';

/**
 * Job processing and the startup sweep. AppModule loads this only when
 * ZILL_ENGINE_WORKERS is not "false" (see workersEnabled()).
 */
@Module({
  imports: [
    TypeOrmModule.forFeature([
      Server,
      Run,
      Project,
      Branch,
      Instance,
      Build,
      Backup,
      BackupStorage,
    ]),
    EngineModule,
    SecretsModule,
    MonitoringModule,
    BackupsModule,
    ActivityModule,
  ],
  providers: [
    EngineProcessor,
    PlaybookRuns,
    ServerBootstrap,
    InstanceDeploy,
    InstanceRemove,
    InstanceConfigure,
    InstanceBackup,
    InstanceRestore,
    BackupSchedule,
    StaleRuns,
    MetricsCollector,
  ],
  exports: [
    ServerBootstrap,
    InstanceDeploy,
    InstanceRemove,
    InstanceConfigure,
    InstanceBackup,
    InstanceRestore,
    BackupSchedule,
    StaleRuns,
    MetricsCollector,
  ],
})
export class EngineWorkersModule {}
