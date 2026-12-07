import {
  ConflictException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource, type EntityManager, MoreThan, Repository } from 'typeorm';
import { normalizeEmail, User } from '../users/user.entity.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';
import { SESSION_TTL_MS } from './session-cookie.js';
import { Session } from './session.entity.js';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

// Any fixed number: serialises concurrent setups so only one first user is created.
const SETUP_LOCK = 72_430_001;

export interface NewUser {
  name: string;
  email: string;
  password: string;
}

@Injectable()
export class AuthService {
  private readonly throttle = new LoginThrottle();
  // Checked against when the email is unknown, so both cases take as long.
  private readonly dummyHash = hashPassword(randomBytes(16).toString('hex'));

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly dataSource: DataSource,
  ) {}

  async setupNeeded(): Promise<boolean> {
    return (await this.users.count()) === 0;
  }

  async setup(input: NewUser): Promise<{ user: User; token: string }> {
    return this.dataSource.transaction(async (manager) => {
      await manager.query('SELECT pg_advisory_xact_lock($1)', [SETUP_LOCK]);
      if (await manager.count(User))
        throw new ConflictException('Setup is already done');
      const user = await this.createUser(input, manager);
      return { user, token: await this.createSession(user.id, manager) };
    });
  }

  /** Creates an account. Callers check first that the email is free. */
  async createUser(
    input: NewUser,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<User> {
    return manager.save(
      manager.create(User, {
        name: input.name.trim(),
        email: normalizeEmail(input.email),
        passwordHash: await hashPassword(input.password),
      }),
    );
  }

  async login(
    email: string,
    password: string,
  ): Promise<{ user: User; token: string }> {
    const key = normalizeEmail(email);
    if (this.throttle.blocked(key))
      throw new HttpException(
        'Too many failed attempts. Try again in 15 minutes.',
        HttpStatus.TOO_MANY_REQUESTS,
      );

    const user = await this.users.findOneBy({ email: key });
    const ok = await verifyPassword(
      password,
      user?.passwordHash ?? (await this.dummyHash),
    );
    if (!user || !ok) {
      this.throttle.fail(key);
      throw new UnauthorizedException('Wrong email or password');
    }
    this.throttle.reset(key);
    return { user, token: await this.createSession(user.id) };
  }

  async createSession(
    userId: string,
    manager: EntityManager = this.dataSource.manager,
  ): Promise<string> {
    const token = randomBytes(32).toString('base64url');
    await manager.insert(Session, {
      userId,
      tokenHash: sha256(token),
      expiresAt: new Date(Date.now() + SESSION_TTL_MS),
    });
    return token;
  }

  async userForToken(token: string): Promise<User | null> {
    const session = await this.sessions.findOne({
      where: { tokenHash: sha256(token), expiresAt: MoreThan(new Date()) },
      relations: { user: true },
    });
    return session?.user ?? null;
  }

  async logout(token: string): Promise<void> {
    await this.sessions.delete({ tokenHash: sha256(token) });
  }
}
