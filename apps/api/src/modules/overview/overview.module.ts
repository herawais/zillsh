import { Module } from '@nestjs/common';
import { ActivityModule } from '../activity/activity.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { OverviewController } from './overview.controller.js';
import { OverviewService } from './overview.service.js';

@Module({
  imports: [TeamsModule, ActivityModule],
  controllers: [OverviewController],
  providers: [OverviewService],
})
export class OverviewModule {}
