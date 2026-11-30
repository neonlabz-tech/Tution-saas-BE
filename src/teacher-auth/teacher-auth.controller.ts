import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Patch,
  Post,
  Query,
  Res,
  UseGuards,
} from '@nestjs/common';
import type { CookieOptions, Response } from 'express';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../decorators/current-user.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { TeacherChangePasswordDto } from './dto/teacher-change-password.dto.js';
import { TeacherForgotPasswordDto } from './dto/teacher-forgot-password.dto.js';
import { TeacherLoginDto } from './dto/teacher-login.dto.js';
import { TeacherResetPasswordDto } from './dto/teacher-reset-password.dto.js';
import { TeacherJwtGuard } from './guards/teacher-jwt.guard.js';
import {
  TEACHER_COOKIE_MAX_AGE,
  TEACHER_COOKIE_NAME,
  TeacherAuthService,
} from './teacher-auth.service.js';

export function getTeacherCookieOptions(maxAgeMs = TEACHER_COOKIE_MAX_AGE): CookieOptions {
  const isProd = process.env.NODE_ENV === 'production';
  return {
    httpOnly: true,
    sameSite: 'lax',
    secure: isProd,
    path: '/',
    maxAge: maxAgeMs,
  };
}

@Public()
@Controller('teacher-auth')
export class TeacherAuthController {
  constructor(private readonly teacherAuthService: TeacherAuthService) {}

  @Post('login')
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() dto: TeacherLoginDto,
    @Res({ passthrough: true }) res: Response,
  ) {
    const result = await this.teacherAuthService.login(dto);
    res.cookie(
      TEACHER_COOKIE_NAME,
      result.accessToken,
      getTeacherCookieOptions(TEACHER_COOKIE_MAX_AGE),
    );
    return result;
  }

  @UseGuards(TeacherJwtGuard)
  @Get('me')
  async me(@CurrentUser() user: AuthenticatedUser) {
    return this.teacherAuthService.me(user.sub);
  }

  @UseGuards(TeacherJwtGuard)
  @Patch('change-password')
  @HttpCode(HttpStatus.OK)
  async changePassword(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: TeacherChangePasswordDto,
  ) {
    return this.teacherAuthService.changePassword(user.sub, dto);
  }

  @Post('logout')
  @HttpCode(HttpStatus.OK)
  logout(@Res({ passthrough: true }) res: Response) {
    res.clearCookie(TEACHER_COOKIE_NAME, getTeacherCookieOptions(0));
    return { loggedOut: true };
  }

  @Post('forgot-password')
  @HttpCode(HttpStatus.OK)
  async forgotPassword(@Body() dto: TeacherForgotPasswordDto) {
    return this.teacherAuthService.forgotPassword(dto);
  }

  @Get('reset-password/validate')
  async validateResetToken(@Query('token') token: string) {
    const valid = await this.teacherAuthService.validateResetToken(token);
    return { valid };
  }

  @Post('reset-password')
  @HttpCode(HttpStatus.OK)
  async resetPassword(@Body() dto: TeacherResetPasswordDto) {
    return this.teacherAuthService.resetPassword(dto);
  }
}
