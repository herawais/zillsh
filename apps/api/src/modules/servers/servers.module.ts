import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { Run, Server, ThisServerKey } from './entities.js';
import { ServersController } from './servers.controller.js';
import { ServersService } from './servers.service.js';
import { ThisServerController } from './this-server.controller.js';
import { ThisServerService } from './this-server.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Server, Run, ThisServerKey]),
    TeamsModule,
    EngineModule,
    SecretsModule,
    ActivityModule,
  ],
  controllers: [ServersController, ThisServerController],
  providers: [ServersService, ThisServerService],
})
export class ServersModule {}
