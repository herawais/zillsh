import { Module } from '@nestjs/common';
import { EngineModule } from '../../engine/engine.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { DevtoolsController } from './devtools.controller.js';
import { DevtoolsService } from './devtools.service.js';

@Module({
  imports: [TeamsModule, EngineModule, SecretsModule],
  controllers: [DevtoolsController],
  providers: [DevtoolsService],
})
export class DevtoolsModule {}
