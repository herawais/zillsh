import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { SecretBox } from '../secrets/secret-box.js';
import { NotificationDelivery } from './delivery.js';
import type {
  CreatedDestinationDto,
  CreateDestinationDto,
  DestinationDto,
  DestinationTestDto,
  UpdateDestinationDto,
} from './destinations.dto.js';
import { Destination } from './entities.js';
import type { EventChoice } from './events.js';
import {
  DeliveryError,
  parseTarget,
  resolveTarget,
  urlHint,
} from './targets.js';

/** At most this many destinations per team. */
export const MAX_DESTINATIONS = 10;

const toDestination = (d: Destination): DestinationDto => ({
  id: d.id,
  name: d.name,
  type: d.type,
  urlHint: d.urlHint,
  events: d.events as EventChoice[],
  productionOnly: d.productionOnly,
  lastSuccessAt: d.lastSuccessAt,
  lastFailureAt: d.lastFailureAt,
  lastError: d.lastError,
  createdAt: d.createdAt,
});

/** Postgres's unique_violation: UQ on (team, name). */
const nameTaken = (error: unknown) =>
  (error as { driverError?: { code?: string } }).driverError?.code === '23505';

/** A team's destinations. Every query is scoped to the team; the URL and secret never leave encrypted. */
@Injectable()
export class DestinationsService {
  private readonly production = loadConfig().production;

  constructor(
    private readonly dataSource: DataSource,
    private readonly secrets: SecretBox,
    private readonly delivery: NotificationDelivery,
  ) {}

  async list(teamId: string): Promise<DestinationDto[]> {
    const rows = await this.dataSource.manager.find(Destination, {
      where: { teamId },
      order: { name: 'ASC', id: 'ASC' },
    });
    return rows.map(toDestination);
  }

  async create(
    teamId: string,
    body: CreateDestinationDto,
  ): Promise<CreatedDestinationDto> {
    await this.checkUrl(body.url);
    const secret =
      body.type === 'webhook' ? randomBytes(32).toString('hex') : null;
    const saved = await this.dataSource
      .transaction(async (manager) => {
        // Locks the team, so two creations can't both pass the count.
        await manager.query('SELECT 1 FROM teams WHERE id = $1 FOR UPDATE', [
          teamId,
        ]);
        if (
          (await manager.countBy(Destination, { teamId })) >= MAX_DESTINATIONS
        )
          throw new ConflictException(
            `A team has at most ${MAX_DESTINATIONS} destinations`,
          );
        return manager.save(
          manager.create(Destination, {
            teamId,
            name: body.name.trim(),
            type: body.type,
            url: this.secrets.encrypt(body.url),
            urlHint: urlHint(body.url),
            secret: secret && this.secrets.encrypt(secret),
            events: body.events,
            productionOnly: body.productionOnly ?? false,
          }),
        );
      })
      .catch(this.nameConflict);
    return Object.assign(toDestination(saved), { secret });
  }

  async update(
    teamId: string,
    id: string,
    body: UpdateDestinationDto,
  ): Promise<DestinationDto> {
    const destination = await this.find(this.dataSource.manager, teamId, id);
    if (body.url !== undefined) {
      await this.checkUrl(body.url);
      destination.url = this.secrets.encrypt(body.url);
      destination.urlHint = urlHint(body.url);
    }
    if (body.name !== undefined) destination.name = body.name.trim();
    if (body.events !== undefined) destination.events = body.events;
    if (body.productionOnly !== undefined)
      destination.productionOnly = body.productionOnly;
    const saved = await this.dataSource.manager
      .save(destination)
      .catch(this.nameConflict);
    return toDestination(saved);
  }

  /** Its queued deliveries then find no destination, and do nothing. */
  async remove(teamId: string, id: string): Promise<void> {
    const { affected } = await this.dataSource.manager.delete(Destination, {
      id,
      teamId,
    });
    if (!affected) throw new NotFoundException('Destination not found');
  }

  async test(teamId: string, id: string): Promise<DestinationTestDto> {
    return this.delivery.test(
      await this.find(this.dataSource.manager, teamId, id),
    );
  }

  private async find(manager: EntityManager, teamId: string, id: string) {
    const destination = await manager.findOneBy(Destination, { id, teamId });
    if (!destination) throw new NotFoundException('Destination not found');
    return destination;
  }

  /** The target rules on save: in production, HTTPS and no private address. Development allows any. */
  private async checkUrl(url: string) {
    try {
      if (this.production) await resolveTarget(url, true);
      else parseTarget(url, false);
    } catch (error) {
      if (error instanceof DeliveryError)
        throw new BadRequestException(error.message);
      throw error;
    }
  }

  private readonly nameConflict = (error: unknown): never => {
    if (nameTaken(error))
      throw new ConflictException(
        'Another destination of the team has this name',
      );
    throw error;
  };
}
