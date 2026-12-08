import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { ActivityModule } from '../activity/activity.module.js';
import { AuthModule } from '../auth/auth.module.js';
import { Invite, Membership, Team } from './entities.js';
import { TeamGuard } from './team.guard.js';
import {
  InviteLinksController,
  InvitesController,
  MembersController,
  TeamsController,
} from './teams.controller.js';
import { TeamsService } from './teams.service.js';

@Module({
  imports: [
    TypeOrmModule.forFeature([Team, Membership, Invite]),
    AuthModule,
    ActivityModule,
  ],
  controllers: [
    TeamsController,
    MembersController,
    InvitesController,
    InviteLinksController,
  ],
  providers: [TeamsService, TeamGuard],
  // Team-owned resources in other modules guard their routes with TeamGuard.
  exports: [TeamGuard, TeamsService, TypeOrmModule],
})
export class TeamsModule {}
