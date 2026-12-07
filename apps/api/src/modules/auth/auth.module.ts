import { Module, ValidationPipe } from '@nestjs/common';
import { APP_GUARD, APP_PIPE } from '@nestjs/core';
import { TypeOrmModule } from '@nestjs/typeorm';
import { Membership } from '../teams/entities.js';
import { User } from '../users/user.entity.js';
import { AuthController, SetupController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { AuthGuard, JsonOnlyGuard } from './guards.js';
import { Session } from './session.entity.js';

@Module({
  imports: [TypeOrmModule.forFeature([User, Session, Membership])],
  controllers: [SetupController, AuthController],
  providers: [
    AuthService,
    // Global, in this order: JSON bodies only, then a session on every non-public route.
    { provide: APP_GUARD, useClass: JsonOnlyGuard },
    { provide: APP_GUARD, useClass: AuthGuard },
    {
      provide: APP_PIPE,
      useValue: new ValidationPipe({
        whitelist: true,
        forbidNonWhitelisted: true,
        transform: true,
      }),
    },
  ],
  exports: [AuthService],
})
export class AuthModule {}
