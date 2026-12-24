import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import {
  DataSource,
  type EntityManager,
  type FindOperator,
  ILike,
  IsNull,
  MoreThan,
  Repository,
} from 'typeorm';
import {
  contains,
  type Page,
  type PageQuery,
  paging,
} from '../../common/pagination.js';
import { ActivityService } from '../activity/activity.service.js';
import { AuthService } from '../auth/auth.service.js';
import { normalizeEmail, User } from '../users/user.entity.js';
import {
  toTeam,
  type AcceptInviteDto,
  type CreatedInviteDto,
  type CreateTeamDto,
  type InviteDto,
  type InvitePreviewDto,
  type MemberDto,
  type TeamDto,
  type UpdateTeamDto,
} from './dto.js';
import { Invite, Membership, Team } from './entities.js';
import type { Role } from './roles.js';
import { checkTls, newTeam } from './team-rules.js';

const INVITE_TTL_MS = 7 * 24 * 60 * 60_000;
const INVITE_TOKEN = /^[A-Za-z0-9_-]{43}$/;
const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

const toInvite = (invite: Invite): InviteDto => ({
  id: invite.id,
  role: invite.role,
  expiresAt: invite.expiresAt,
  createdAt: invite.createdAt,
});

@Injectable()
export class TeamsService {
  constructor(
    @InjectRepository(Membership)
    private readonly memberships: Repository<Membership>,
    @InjectRepository(Invite) private readonly invites: Repository<Invite>,
    private readonly dataSource: DataSource,
    private readonly auth: AuthService,
    private readonly activity: ActivityService,
  ) {}

  /** The user's teams by name; `q` searches the name. */
  async teamsOf(userId: string, query: PageQuery): Promise<Page<TeamDto>> {
    const teams = this.memberships
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.team', 'team')
      .where('m.userId = :userId', { userId });
    if (query.q) teams.andWhere('team.name ILIKE :q', { q: contains(query.q) });
    // The join is many-to-one, so LIMIT counts teams.
    const { take, skip } = paging(query);
    const [rows, total] = await teams
      .orderBy('team.name', 'ASC')
      .addOrderBy('team.id', 'ASC')
      .limit(take)
      .offset(skip)
      .getManyAndCount();
    return { rows: rows.map((m) => toTeam(m.team, m.role)), total };
  }

  /** The team with its domain and certificates, and its owner: all or nothing. */
  async create(userId: string, input: CreateTeamDto): Promise<TeamDto> {
    const fields = newTeam(input);
    return this.dataSource.transaction(async (manager) => {
      const team = await manager.save(manager.create(Team, fields));
      await manager.insert(Membership, {
        teamId: team.id,
        userId,
        role: 'owner',
      });
      return toTeam(team, 'owner');
    });
  }

  async update(actor: Membership, changes: UpdateTeamDto): Promise<TeamDto> {
    const team = await this.dataSource.manager.findOneByOrFail(Team, {
      id: actor.teamId,
    });
    if (changes.name !== undefined) team.name = changes.name.trim();
    if (changes.baseDomain !== undefined) team.baseDomain = changes.baseDomain;
    if (changes.tls !== undefined) team.tls = changes.tls;
    if (changes.tlsEmail !== undefined) team.tlsEmail = changes.tlsEmail;
    checkTls(team);
    await this.dataSource.manager.save(team);
    return toTeam(team, actor.role);
  }

  async remove(teamId: string): Promise<void> {
    try {
      await this.dataSource.manager.delete(Team, teamId);
    } catch (error) {
      // servers.team_id and instances.team_id are ON DELETE RESTRICT
      // (Postgres 23001): the team still has some.
      const code = (error as { driverError?: { code?: string } }).driverError
        ?.code;
      if (code === '23001' || code === '23503')
        throw new ConflictException(
          "Remove the team's instances and servers first",
        );
      throw error;
    }
  }

  /** By name; `q` searches the name and the email. */
  async members(teamId: string, query: PageQuery): Promise<Page<MemberDto>> {
    const members = this.memberships
      .createQueryBuilder('m')
      .innerJoinAndSelect('m.user', 'user')
      .where('m.teamId = :teamId', { teamId });
    if (query.q)
      members.andWhere('(user.name ILIKE :q OR user.email ILIKE :q)', {
        q: contains(query.q),
      });
    // The join is many-to-one, so LIMIT counts members.
    const { take, skip } = paging(query);
    const [rows, total] = await members
      .orderBy('user.name', 'ASC')
      .addOrderBy('user.email', 'ASC')
      .limit(take)
      .offset(skip)
      .getManyAndCount();
    return {
      rows: rows.map((m) => ({
        userId: m.userId,
        name: m.user.name,
        email: m.user.email,
        role: m.role,
        joinedAt: m.createdAt,
      })),
      total,
    };
  }

  async changeRole(
    actor: Membership,
    userId: string,
    role: Role,
  ): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      const target = await this.findMember(manager, actor.teamId, userId);
      if (
        actor.role !== 'owner' &&
        (target.role === 'owner' || role === 'owner')
      )
        throw new ForbiddenException(
          'Only owners can grant or remove the owner role',
        );
      if (target.role === 'owner' && role !== 'owner')
        await this.keepAnOwner(manager, actor.teamId);
      await manager.update(Membership, target.id, { role });
      // What the new role may not invite (createInvite) ends with the old one:
      // an admin's invites of owners, and all of a developer's.
      if (role !== 'owner')
        await this.endInvites(manager, actor.teamId, userId, {
          ...(role === 'admin' && { role: 'owner' }),
        });
    });
  }

  async removeMember(actor: Membership, userId: string): Promise<void> {
    const leaving = userId === actor.userId;
    const ended = await this.dataSource.transaction(async (manager) => {
      const target = await this.findMember(manager, actor.teamId, userId);
      if (!leaving && actor.role === 'developer')
        throw new ForbiddenException(
          'Your role in this team does not allow this',
        );
      if (!leaving && actor.role === 'admin' && target.role === 'owner')
        throw new ForbiddenException('Only owners can remove an owner');
      if (target.role === 'owner')
        await this.keepAnOwner(manager, actor.teamId);
      await manager.delete(Membership, target.id);
      // Nobody joins on the word of someone who is no longer a member.
      return this.endInvites(manager, actor.teamId, userId);
    });
    const { name } = await this.dataSource.manager.findOneByOrFail(User, {
      id: userId,
    });
    await this.activity.record({
      teamId: actor.teamId,
      kind: 'member.removed',
      message:
        (leaving ? `${name} left the team` : `${name} was removed`) +
        (ended
          ? `, and the ${ended} pending invite${ended === 1 ? '' : 's'} they made ended`
          : ''),
      link: `/teams/${actor.teamId}/members`,
      actorId: actor.userId,
    });
    // Their open streams re-check at once, and close.
    await this.activity.changed(actor.teamId, { kind: 'member', id: userId });
  }

  async createInvite(actor: Membership, role: Role): Promise<CreatedInviteDto> {
    if (role === 'owner' && actor.role !== 'owner')
      throw new ForbiddenException('Only owners can invite owners');
    const token = randomBytes(32).toString('base64url');
    const invite = await this.invites.save(
      this.invites.create({
        teamId: actor.teamId,
        role,
        tokenHash: sha256(token),
        createdBy: actor.userId,
        expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      }),
    );
    return {
      id: invite.id,
      role: invite.role,
      expiresAt: invite.expiresAt,
      createdAt: invite.createdAt,
      token,
    };
  }

  /** Newest first; `q` searches the role. */
  async pendingInvites(
    teamId: string,
    query: PageQuery,
  ): Promise<Page<InviteDto>> {
    const [rows, total] = await this.invites.findAndCount({
      where: {
        teamId,
        acceptedAt: IsNull(),
        expiresAt: MoreThan(new Date()),
        // A role is a string in the database, so it is searched as one.
        ...(query.q
          ? { role: ILike(contains(query.q)) as FindOperator<Role> }
          : {}),
      },
      order: { createdAt: 'DESC', id: 'DESC' },
      ...paging(query),
    });
    return { rows: rows.map(toInvite), total };
  }

  async revokeInvite(teamId: string, inviteId: string): Promise<void> {
    const { affected } = await this.invites.delete({
      id: inviteId,
      teamId,
      acceptedAt: IsNull(),
    });
    if (!affected) throw new NotFoundException('Invite not found');
  }

  async previewInvite(token: string): Promise<InvitePreviewDto> {
    const invite = await this.usableInvite(token);
    return {
      teamName: invite.team.name,
      role: invite.role,
      expiresAt: invite.expiresAt,
    };
  }

  /**
   * Joins the team with the invite's role. A logged-in user joins as
   * themself. Otherwise a new account is created from `details`; an email
   * that already has an account must log in first.
   */
  async acceptInvite(
    token: string,
    user: User | null,
    details: AcceptInviteDto,
  ): Promise<{ team: TeamDto; newSession?: string }> {
    const invite = await this.usableInvite(token);
    const joined = await this.dataSource.transaction(async (manager) => {
      let member = user;
      if (!member) {
        if (!details.name || !details.email || !details.password)
          throw new BadRequestException(
            'name, email and password are required to create an account',
          );
        if (
          await manager.existsBy(User, { email: normalizeEmail(details.email) })
        )
          throw new ConflictException(
            'This email already has an account. Log in first, then open the link again.',
          );
        member = await this.auth.createUser(
          {
            name: details.name,
            email: details.email,
            password: details.password,
          },
          manager,
        );
      } else if (
        await manager.existsBy(Membership, {
          teamId: invite.teamId,
          userId: member.id,
        })
      ) {
        throw new ConflictException('You are already a member of this team');
      }

      // One statement, so two people can never use the same link.
      const claimed: unknown[] = await manager.query(
        `UPDATE invites SET accepted_at = now(), accepted_by = $2
         WHERE id = $1 AND accepted_at IS NULL AND expires_at > now() RETURNING id`,
        [invite.id, member.id],
      );
      if (!(claimed[0] as unknown[]).length)
        throw new NotFoundException('This invite link is not valid');

      await manager.insert(Membership, {
        teamId: invite.teamId,
        userId: member.id,
        role: invite.role,
      });
      const team = toTeam(invite.team, invite.role);
      return user
        ? { member, team }
        : {
            member,
            team,
            newSession: await this.auth.createSession(member.id, manager),
          };
    });
    const { member, ...result } = joined;
    // After the commit, so the new account exists for everyone reading it.
    await this.activity.record({
      teamId: invite.teamId,
      kind: 'member.joined',
      message: `${member.name} joined as ${invite.role}`,
      link: `/teams/${invite.teamId}/members`,
      actorId: member.id,
    });
    return result;
  }

  private async usableInvite(token: string): Promise<Invite> {
    const invite = INVITE_TOKEN.test(token)
      ? await this.invites.findOne({
          where: {
            tokenHash: sha256(token),
            acceptedAt: IsNull(),
            expiresAt: MoreThan(new Date()),
          },
          relations: { team: true },
        })
      : null;
    if (!invite) throw new NotFoundException('This invite link is not valid');
    return invite;
  }

  private async findMember(
    manager: EntityManager,
    teamId: string,
    userId: string,
  ) {
    const target = await manager.findOneBy(Membership, { teamId, userId });
    if (!target) throw new NotFoundException('Member not found');
    return target;
  }

  /** Deletes the pending invites a member made in the team; how many. An expired one was pending no longer. */
  private async endInvites(
    manager: EntityManager,
    teamId: string,
    createdBy: string,
    only: { role?: Role } = {},
  ): Promise<number> {
    const { affected } = await manager.delete(Invite, {
      teamId,
      createdBy,
      acceptedAt: IsNull(),
      expiresAt: MoreThan(new Date()),
      ...only,
    });
    return affected ?? 0;
  }

  /** Refuses a change that would leave the team without an owner. */
  private async keepAnOwner(manager: EntityManager, teamId: string) {
    // Locks the owners' rows, so two owners demoting each other cannot both succeed.
    const owners: unknown[] = await manager.query(
      `SELECT id FROM memberships WHERE team_id = $1 AND role = 'owner' FOR UPDATE`,
      [teamId],
    );
    if (owners.length <= 1)
      throw new ConflictException('A team needs at least one owner');
  }
}
