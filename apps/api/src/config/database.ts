import type { DataSourceOptions } from 'typeorm';
import { Accounts1796674874242 } from '../migrations/1796674874242-Accounts.js';
import { Teams1796675784719 } from '../migrations/1796675784719-Teams.js';
import { Servers1796676313454 } from '../migrations/1796676313454-Servers.js';
import { Projects1796678845151 } from '../migrations/1796678845151-Projects.js';
import { Stages1796679518353 } from '../migrations/1796679518353-Stages.js';
import { Backups1796680653102 } from '../migrations/1796680653102-Backups.js';
import { Metrics1796681734887 } from '../migrations/1796681734887-Metrics.js';
import { Monitoring1796682304189 } from '../migrations/1796682304189-Monitoring.js';
import { Activity1796731601659 } from '../migrations/1796731601659-Activity.js';
import { SetupTokens1796810200774 } from '../migrations/1796810200774-SetupTokens.js';
import { ThisServer1796824484572 } from '../migrations/1796824484572-ThisServer.js';
import { InstanceSettings1796848946543 } from '../migrations/1796848946543-InstanceSettings.js';
import { InstancesFirst1796900656052 } from '../migrations/1796900656052-InstancesFirst.js';
import { UpdateAdminPassword1796900656053 } from '../migrations/1796900656053-UpdateAdminPassword.js';
import { InstanceRemovalRun1796900656054 } from '../migrations/1796900656054-InstanceRemovalRun.js';
import { SettingsVersions1796904103222 } from '../migrations/1796904103222-SettingsVersions.js';
import { InstanceRestartRun1796911200000 } from '../migrations/1796911200000-InstanceRestartRun.js';
import { Destinations1796970712176 } from '../migrations/1796970712176-Destinations.js';
import { Domains1797096299326 } from '../migrations/1797096299326-Domains.js';
import { DomainAlerts1797106988950 } from '../migrations/1797106988950-DomainAlerts.js';
import { InstanceSizes1797113200612 } from '../migrations/1797113200612-InstanceSizes.js';
import { BackupStorages1797252602580 } from '../migrations/1797252602580-BackupStorages.js';
import { Integrations1797519737908 } from '../migrations/1797519737908-Integrations.js';
import { LoginLinks1797529920237 } from '../migrations/1797529920237-LoginLinks.js';
import { CloudProviders1797612000000 } from '../migrations/1797612000000-CloudProviders.js';
import { Restores1797708666675 } from '../migrations/1797708666675-Restores.js';
import { BackupsLikeOdoo1797879184704 } from '../migrations/1797879184704-BackupsLikeOdoo.js';
import { Clusters1798003200000 } from '../migrations/1798003200000-Clusters.js';
import { ClusterInstances1798020000000 } from '../migrations/1798020000000-ClusterInstances.js';
import { DatabaseNames1798100000000 } from '../migrations/1798100000000-DatabaseNames.js';
import { SubmoduleKeys1798188898981 } from '../migrations/1798188898981-SubmoduleKeys.js';
import { Metric } from '../engine/metrics/metric.entity.js';
import { Activity } from '../modules/activity/activity.entity.js';
import { Session } from '../modules/auth/session.entity.js';
import { SetupToken } from '../modules/auth/setup-token.entity.js';
import {
  Alert,
  Destination,
  Notification,
  NotificationRead,
} from '../modules/monitoring/entities.js';
import { Backup, BackupStorage, Restore } from '../modules/backups/entities.js';
import { TeamIntegration } from '../modules/integrations/entities.js';
import { SubmoduleKey } from '../modules/submodule-keys/entities.js';
import { LoginKey } from '../modules/login-links/login-key.entity.js';
import {
  Domain,
  Instance,
  InstanceSize,
  Repository,
  SettingsVersion,
  Update,
} from '../modules/instances/entities.js';
import { Run, Server, ThisServerKey } from '../modules/servers/entities.js';
import { Invite, Membership, Team } from '../modules/teams/entities.js';
import { User } from '../modules/users/user.entity.js';

// Every entity and migration is listed here, not found by file name: TypeORM
// would load those files with Node directly, bypassing the TypeScript build in
// tests. Add new ones to these lists.
const entities = [
  User,
  Session,
  Team,
  Membership,
  Invite,
  Server,
  Run,
  Instance,
  Repository,
  Update,
  SettingsVersion,
  Domain,
  InstanceSize,
  BackupStorage,
  Backup,
  Restore,
  TeamIntegration,
  Metric,
  Notification,
  NotificationRead,
  Alert,
  Destination,
  Activity,
  SetupToken,
  ThisServerKey,
  LoginKey,
  SubmoduleKey,
];
const migrations = [
  Accounts1796674874242,
  Teams1796675784719,
  Servers1796676313454,
  Projects1796678845151,
  Stages1796679518353,
  Backups1796680653102,
  Metrics1796681734887,
  Monitoring1796682304189,
  Activity1796731601659,
  SetupTokens1796810200774,
  ThisServer1796824484572,
  InstanceSettings1796848946543,
  InstancesFirst1796900656052,
  UpdateAdminPassword1796900656053,
  InstanceRemovalRun1796900656054,
  SettingsVersions1796904103222,
  InstanceRestartRun1796911200000,
  Destinations1796970712176,
  Domains1797096299326,
  DomainAlerts1797106988950,
  InstanceSizes1797113200612,
  BackupStorages1797252602580,
  Integrations1797519737908,
  LoginLinks1797529920237,
  CloudProviders1797612000000,
  Restores1797708666675,
  BackupsLikeOdoo1797879184704,
  Clusters1798003200000,
  ClusterInstances1798020000000,
  DatabaseNames1798100000000,
  SubmoduleKeys1798188898981,
];

// Shared by the app (app.module.ts) and the TypeORM CLI (data-source.ts).
export function databaseOptions(databaseUrl: string): DataSourceOptions {
  return {
    type: 'postgres',
    url: databaseUrl,
    entities,
    migrations,
    migrationsRun: true, // the app applies pending migrations when it starts
    synchronize: false,
    // UUIDs from Postgres's built-in gen_random_uuid(): no extension to install.
    uuidExtension: 'pgcrypto',
    installExtensions: false,
    // Fail fast instead of hanging when Postgres is unreachable.
    extra: { connectionTimeoutMillis: 3000 },
  };
}
