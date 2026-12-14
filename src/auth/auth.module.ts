import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { getJwtModuleOptions } from '../config/auth.config.js';
import {
  Notification,
  NotificationSchema,
} from '../notifications/schemas/notification.schema.js';
import { Settings, SettingsSchema } from '../settings/schemas/settings.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { AuthController } from './auth.controller.js';
import { AuthService } from './auth.service.js';
import { JwtAuthGuard } from './guards/jwt-auth.guard.js';
import { RolesGuard } from './guards/roles.guard.js';
import { LoginRateLimiterService } from './login-rate-limiter.service.js';
import { MailService } from './mail.service.js';

import { RevokedSession, RevokedSessionSchema, SessionRevocationService } from './session-revocation.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: RevokedSession.name, schema: RevokedSessionSchema },
      { name: User.name, schema: UserSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: Settings.name, schema: SettingsSchema },
    ]),
    JwtModule.registerAsync({
      inject: [ConfigService],
      useFactory: getJwtModuleOptions,
    }),
  ],
  controllers: [AuthController],
  providers: [
    AuthService,
    MailService,
    JwtAuthGuard,
    RolesGuard,
    LoginRateLimiterService,
    SessionRevocationService,
  ],
  exports: [
    AuthService,
    MailService,
    JwtModule,
    MongooseModule,
    JwtAuthGuard,
    RolesGuard,
    LoginRateLimiterService,
    SessionRevocationService,
  ],
})
export class AuthModule {}
