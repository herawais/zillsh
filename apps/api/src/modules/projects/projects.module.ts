import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { Branch, Build, Instance, Project } from './entities.js';
import { InstanceSettingsService } from './instance-settings.service.js';
import { InstancesController } from './instances.controller.js';
import {
  ProjectsController,
  WebhooksController,
} from './projects.controller.js';
import { ProjectsService } from './projects.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Project, Branch, Instance, Build]),
    TeamsModule,
    EngineModule,
    SecretsModule,
    ActivityModule,
  ],
  controllers: [ProjectsController, InstancesController, WebhooksController],
  providers: [ProjectsService, InstanceSettingsService],
})
export class ProjectsModule {}
