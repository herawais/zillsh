import { Module } from '@nestjs/common';
import { EngineModule } from '../../engine/engine.module.js';
import { ActivityModule } from '../activity/activity.module.js';
import { SecretsModule } from '../secrets/secrets.module.js';
import { TeamsModule } from '../teams/teams.module.js';
import { AlertsService } from './alerts.service.js';
import { NotificationDelivery } from './delivery.js';
import { DestinationsController } from './destinations.controller.js';
import { DestinationsService } from './destinations.service.js';
import { MonitoringController } from './monitoring.controller.js';

@Module({
  imports: [TeamsModule, EngineModule, SecretsModule, ActivityModule],
  controllers: [MonitoringController, DestinationsController],
  providers: [AlertsService, NotificationDelivery, DestinationsService],
  // The engine raises alerts and delivers notifications (a contract: api writes, engine reads).
  exports: [AlertsService, NotificationDelivery],
})
export class MonitoringModule {}
