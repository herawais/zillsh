import {
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomBytes } from 'node:crypto';
import { DataSource, type EntityManager, MoreThan, Repository } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { normalizeEmail, User } from '../users/user.entity.js';
import { LoginThrottle } from './login-throttle.js';
import { hashPassword, verifyPassword } from './password.js';
import { SESSION_TTL_MS } from './session-cookie.js';
import { Session } from './session.entity.js';
import {
  deleteSetupTokens,
  lockSetup,
  setupTokenValid,
} from './setup-token.js';

const sha256 = (value: string) =>
  createHash('sha256').update(value).digest('hex');

// One answer for a missing, wrong, expired or used setup token.
const INVALID_SETUP_LINK = 'This setup link is invalid or has expired';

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
  private readonly fixedSetupToken = loadConfig().setupToken;

  constructor(
    @InjectRepository(User) private readonly users: Repository<User>,
    @InjectRepository(Session) private readonly sessions: Repository<Session>,
    private readonly dataSource: DataSource,
  ) {}

  /** tokenValid: the setup token given can create the first account now. */
  async setupStatus(
    setupToken: string | undefined,
  ): Promise<{ needed: boolean; tokenValid: boolean }> {
    const needed = (await this.users.count()) === 0;
    const tokenValid =
      needed &&
      (await setupTokenValid(
        this.dataSource.manager,
        setupToken,
        this.fixedSetupToken,
      ));
    return { needed, tokenValid };
  }

  async setup(
    input: NewUser,
    setupToken: string | undefined,
  ): Promise<{ user: User; token: string }> {
    return this.dataSource.transaction(async (manager) => {
      if (!(await lockSetup(manager)))
        throw new ConflictException('Setup is already done');
      if (!(await setupTokenValid(manager, setupToken, this.fixedSetupToken)))
        throw new ForbiddenException(INVALID_SETUP_LINK);
      const user = await this.createUser(input, manager);
      await deleteSetupTokens(manager); // used, and setup is now closed for good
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
