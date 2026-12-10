import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { Instance, Repository, SettingsVersion, Update } from './entities.js';
import { InstancesController } from './instances.controller.js';
import { InstancesService } from './instances.service.js';
import { RepositoriesService } from './repositories.service.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';
import { UpdatesService } from './updates.service.js';
import { WebhooksController } from './webhooks.controller.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Instance, Repository, Update, SettingsVersion]),
    TeamsModule,
    EngineModule,
    SecretsModule,
    ActivityModule,
  ],
  controllers: [InstancesController, SettingsController, WebhooksController],
  providers: [
    InstancesService,
    RepositoriesService,
    UpdatesService,
    SettingsService,
  ],
})
export class InstancesModule {}
