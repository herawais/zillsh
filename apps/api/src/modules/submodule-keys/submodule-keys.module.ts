import { Module } from '@nestjs/common';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { SubmoduleKeysController } from './submodule-keys.controller.js';
import { SubmoduleKeysService } from './submodule-keys.service.js';

@Module({
  imports: [TeamsModule, EngineModule, SecretsModule, ActivityModule],
  controllers: [SubmoduleKeysController],
  providers: [SubmoduleKeysService],
})
export class SubmoduleKeysModule {}
