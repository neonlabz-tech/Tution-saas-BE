import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import { getJwtModuleOptions } from '../config/auth.config.js';
import { Teacher, TeacherSchema } from '../teachers/schemas/teacher.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { TeacherJwtGuard } from './guards/teacher-jwt.guard.js';
import { TeacherAuthController } from './teacher-auth.controller.js';
import { TeacherAuthService } from './teacher-auth.service.js';

import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    AuthModule,
    ConfigModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: getJwtModuleOptions,
    }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Teacher.name, schema: TeacherSchema },
    ]),
  ],
  controllers: [TeacherAuthController],
  providers: [TeacherAuthService, TeacherJwtGuard],
  exports: [TeacherAuthService, TeacherJwtGuard],
})
export class TeacherAuthModule {}
