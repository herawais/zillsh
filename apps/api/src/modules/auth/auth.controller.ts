import {
  Body,
  Controller,
  Get,
  HttpCode,
  Post,
  Query,
  Req,
  Res,
} from '@nestjs/common';
import {
  ApiConflictResponse,
  ApiCookieAuth,
  ApiCreatedResponse,
  ApiForbiddenResponse,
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
import { toTeam } from '../teams/dto.js';
import { Membership } from '../teams/entities.js';
import type { User } from '../users/user.entity.js';
import { AuthService } from './auth.service.js';
import {
  LoginDto,
  MeDto,
  MeWithTeamsDto,
  SetupDto,
  SetupQueryDto,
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
  async status(@Query() query: SetupQueryDto): Promise<SetupStatusDto> {
    return this.auth.setupStatus(query.token);
  }

  @Public()
  @Post()
  @ApiCreatedResponse({
    type: MeDto,
    description: 'The first account, now logged in',
  })
  @ApiForbiddenResponse({
    description: 'The setup token is missing, wrong, expired or used',
  })
  @ApiConflictResponse({ description: 'An account already exists' })
  async setup(
    @Body() body: SetupDto,
    @Res({ passthrough: true }) res: Response,
  ): Promise<MeDto> {
    const { user, token } = await this.auth.setup(body, body.token);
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
      teams: memberships.map((m) => toTeam(m.team, m.role)),
    };
  }
}
