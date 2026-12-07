import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiNoContentResponse,
  ApiOkResponse,
  ApiTags,
  ApiTooManyRequestsResponse,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import type { Request, Response } from 'express';
import { InjectRepository } from '@nestjs/typeorm';
import { Repository } from 'typeorm';
import { loadConfig } from '../../config/config.js';
import { Membership } from '../teams/entities.js';
import type { User } from '../users/user.entity.js';
import { AuthService } from './auth.service.js';
import {
  LoginDto,
  MeDto,
  MeWithTeamsDto,
  NewAccountDto,
  SetupStatusDto,
  toMe,
} from './dto.js';
import { CurrentUser, Public } from './guards.js';
import {
  clearSessionCookie,
  readSessionCookie,
  setSessionCookie,
} from './session-cookie.js';

@ApiTags('auth')
@Controller('setup')
export class SetupController {
  private readonly secure = loadConfig().secureCookies;

  constructor(private readonly auth: AuthService) {}

  @Public()
  @Get()
  @ApiOkResponse({ type: SetupStatusDto })
  async status(): Promise<SetupStatusDto> {
    return { needed: await this.auth.setupNeeded() };
  }

  @Public()
  @Post()
  @ApiCreatedResponse({
    type: MeDto,
    description: 'The first account, now logged in',
  })
  @ApiConflictResponse({ description: 'An account already exists' })
  async setup(
    @Body() body: NewAccountDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    const { user, token } = await this.auth.setup(body);
    setSessionCookie(res, token, this.secure);
    return toMe(user);
  }
}

@ApiTags('auth')
@Controller('auth')
export class AuthController {
  private readonly secure = loadConfig().secureCookies;

  constructor(
    private readonly auth: AuthService,
    @InjectRepository(Membership)
    private readonly memberships: Repository<Membership>,
  ) {}

  @Public()
  @Post('login')
  @HttpCode(200)
  @ApiOkResponse({ type: MeDto })
  @ApiUnauthorizedResponse({ description: 'Wrong email or password' })
  @ApiTooManyRequestsResponse({
    description: 'Too many failed attempts for this email',
  })
  async login(
    @Body() body: LoginDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    const { user, token } = await this.auth.login(body.email, body.password);
    setSessionCookie(res, token, this.secure);
    return toMe(user);
  }

  @Post('logout')
  @HttpCode(204)
  @ApiCookieAuth()
  @ApiNoContentResponse()
  async logout(
    @Req() req: Request,
    @Res({ passthrough: true }) res: Response,
  ): Promise<void> {
    const token = readSessionCookie(req.headers.cookie);
    if (token) await this.auth.logout(token);
    clearSessionCookie(res, this.secure);
  }

  @Get('me')
  @ApiCookieAuth()
  @ApiOkResponse({ type: MeWithTeamsDto })
  @ApiUnauthorizedResponse()
  async me(@CurrentUser() user: User): Promise<MeWithTeamsDto> {
    const memberships = await this.memberships.find({
      where: { userId: user.id },
      relations: { team: true },
      order: { team: { name: 'ASC' } },
    });
    return {
      id: user.id,
      name: user.name,
      email: user.email,
      teams: memberships.map((m) => ({
        id: m.team.id,
        name: m.team.name,
        role: m.role,
      })),
    };
  }
}
