import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Membership } from '../teams/entities.js';
import { Activity } from './activity.entity.js';
import { ActivityController } from './activity.controller.js';
import { ActivityService } from './activity.service.js';
import { LiveEvents } from './live-events.js';

// Imports Membership directly, not TeamsModule: TeamsModule records member
// activity, so importing it here would make a cycle. TeamGuard only needs the
// Membership repository.
@Module({
  imports: [TypeOrmModule.forFeature([Activity, Membership])],
  controllers: [ActivityController],
  providers: [ActivityService, LiveEvents],
  // The api's services and the engine record activity (a contract: api writes, engine reads).
  exports: [ActivityService],
})
export class ActivityModule {}
