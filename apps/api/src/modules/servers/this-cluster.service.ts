import {
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import type { Repository } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { isFirstAccount } from '../users/first-account.js';
import type { ServerDto, ThisClusterDto } from './dto.js';
import { Server } from './entities.js';
import { ServersService } from './servers.service.js';

const TAKEN = 'Another team already uses this cluster';

/**
 * "This cluster": the Kubernetes cluster Zillsh runs in, added like a server
 * by one team at a time, once the operator turned it on in the chart
 * (decision 0017). ThisServerService is its pattern, also in who adds it: the
 * first account alone, since its instances run beside Zillsh itself.
 */
@Injectable()
export class ThisClusterService {
  private readonly cluster = loadConfig().cluster;

  constructor(
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    private readonly serversService: ServersService,
  ) {}

  async status(teamId: string, userId: string): Promise<ThisClusterDto> {
    if (!this.cluster) return { available: false };
    if (!(await isFirstAccount(this.servers, userId)))
      return { available: false };
    const added = await this.servers.findOneBy({ kind: 'cluster' });
    if (!added) return { available: true };
    // Already among this team's servers: there is nothing to add.
    if (added.teamId === teamId) return { available: false };
    return { available: true, taken: true };
  }

  /** A server of kind `cluster`, with its check queued. */
  async add(teamId: string, userId: string, name: string): Promise<ServerDto> {
    if (!this.cluster)
      throw new NotFoundException(
        "Zillsh isn't set up to run Odoo in a cluster. Turn on instances.enabled in its Helm chart first.",
      );
    if (!(await isFirstAccount(this.servers, userId)))
      throw new ForbiddenException(
        'Only the account that set Zillsh up can add the cluster Zillsh runs in',
      );
    const added = await this.servers.findOneBy({ kind: 'cluster' });
    if (added)
      throw new ConflictException(
        added.teamId === teamId ? 'Your team already uses this cluster' : TAKEN,
      );

    let serverId: string;
    try {
      serverId = (
        await this.servers.save(
          this.servers.create({ teamId, name: name.trim(), kind: 'cluster' }),
        )
      ).id;
    } catch (error) {
      // UQ_servers_cluster (23505): another team added it meanwhile.
      if (
        (error as { driverError?: { code?: string } }).driverError?.code ===
        '23505'
      )
        throw new ConflictException(TAKEN);
      throw error;
    }
    await this.serversService.bootstrap(teamId, serverId, userId);
    return this.serversService.get(teamId, serverId);
  }
}
