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
import type { ServerDto, ThisServerDto } from './dto.js';
import { Server, ThisServerKey } from './entities.js';
import { ServersService } from './servers.service.js';

const TAKEN = 'Another team already manages this server';
const ON_KUBERNETES =
  'Zillsh runs on Kubernetes: a pod has no server of its own to manage. Add a server you have instead.';

/**
 * Adding the machine Zillsh runs on, once the installer prepared it. Zillsh
 * holds root's key for it, so only the first account adds it, to a team it is
 * an owner or admin of.
 */
@Injectable()
export class ThisServerService {
  private readonly config = loadConfig();
  /** On Kubernetes there is none, even with a key row (decision 0016). */
  private readonly kubernetes = this.config.mode === 'kubernetes';
  /** How the API reaches the machine it runs on: ZILL_THIS_SERVER_HOST. */
  private readonly host = this.config.thisServerHost;

  constructor(
    @InjectRepository(ThisServerKey)
    private readonly keys: Repository<ThisServerKey>,
    @InjectRepository(Server) private readonly servers: Repository<Server>,
    private readonly serversService: ServersService,
  ) {}

  async status(teamId: string, userId: string): Promise<ThisServerDto> {
    if (this.kubernetes) return { available: false };
    if (!(await this.keys.existsBy({ id: 1 }))) return { available: false };
    if (!(await isFirstAccount(this.servers, userId)))
      return { available: false };
    const managed = await this.servers.findOneBy({ thisServer: true });
    if (!managed) return { available: true };
    // Already among this team's servers: there is nothing to add.
    if (managed.teamId === teamId) return { available: false };
    return { available: true, taken: true };
  }

  /** A normal server with a copy of the prepared key, still encrypted, and its bootstrap queued. */
  async add(teamId: string, userId: string, name: string): Promise<ServerDto> {
    if (this.kubernetes) throw new ConflictException(ON_KUBERNETES);
    const key = await this.keys.findOneBy({ id: 1 });
    if (!key)
      throw new NotFoundException(
        "This server isn't prepared. Run Zillsh's installer again with --this-server.",
      );
    if (!(await isFirstAccount(this.servers, userId)))
      throw new ForbiddenException(
        'Only the account that set Zillsh up can add the server Zillsh runs on',
      );
    const managed = await this.servers.findOneBy({ thisServer: true });
    if (managed)
      throw new ConflictException(
        managed.teamId === teamId
          ? 'Your team already manages this server'
          : TAKEN,
      );

    let serverId: string;
    try {
      serverId = (
        await this.servers.save(
          this.servers.create({
            teamId,
            name: name.trim(),
            host: this.host,
            port: key.port,
            sshUser: key.sshUser,
            privateKey: key.privateKey,
            publicKey: key.publicKey,
            hostKey: key.hostKey,
            thisServer: true,
          }),
        )
      ).id;
    } catch (error) {
      // UQ_servers_this_server (23505): another team added it meanwhile.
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
