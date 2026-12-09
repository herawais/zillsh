import { Module } from '@nestjs/common';
import { TeamsModule } from '../teams/teams.module.js';
import { OverviewController } from './overview.controller.js';
import { OverviewService } from './overview.service.js';

@Module({
  imports: [TeamsModule],
  controllers: [OverviewController],
  providers: [OverviewService],
})
export class OverviewModule {}
