import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { BackupsController } from './backups.controller.js';
import { BackupsService } from './backups.service.js';
import { Backup, BackupStorage } from './entities.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([BackupStorage, Backup]),
    TeamsModule,
    EngineModule,
    SecretsModule,
    ActivityModule,
  ],
  controllers: [BackupsController],
  providers: [BackupsService],
  exports: [BackupsService],
})
export class BackupsModule {}
