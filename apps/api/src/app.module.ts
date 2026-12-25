import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { loadConfig } from './config/config.js';
import { databaseOptions } from './config/database.js';
import { workersEnabled } from './engine/engine.config.js';
import { EngineModule } from './engine/engine.module.js';
import { EngineWorkersModule } from './engine/processors/engine-workers.module.js';
import { AboutModule } from './modules/about/about.module.js';
import { ActivityModule } from './modules/activity/activity.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { BackupsModule } from './modules/backups/backups.module.js';
import { DevtoolsModule } from './modules/devtools/devtools.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { InstancesModule } from './modules/instances/instances.module.js';
import { IntegrationsModule } from './modules/integrations/integrations.module.js';
import { LoginLinksModule } from './modules/login-links/login-links.module.js';
import { MonitoringModule } from './modules/monitoring/monitoring.module.js';
import { OverviewModule } from './modules/overview/overview.module.js';
import { ServersModule } from './modules/servers/servers.module.js';
import { SubmoduleKeysModule } from './modules/submodule-keys/submodule-keys.module.js';
import { TeamsModule } from './modules/teams/teams.module.js';

@Module({
  imports: [
    TypeOrmModule.forRootAsync({
      useFactory: () => databaseOptions(loadConfig().databaseUrl),
    }),
    EngineModule,
    ...(workersEnabled() ? [EngineWorkersModule] : []),
    AuthModule,
    TeamsModule,
    ServersModule,
    InstancesModule,
    IntegrationsModule,
    SubmoduleKeysModule,
    LoginLinksModule,
    BackupsModule,
    MonitoringModule,
    ActivityModule,
    DevtoolsModule,
    OverviewModule,
    AboutModule,
    HealthModule,
  ],
})
export class AppModule {}
