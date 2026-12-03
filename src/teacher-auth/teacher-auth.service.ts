import { randomUUID } from 'node:crypto';
import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectModel } from '@nestjs/mongoose';
import bcrypt from 'bcryptjs';
import { randomBytes } from 'node:crypto';
import type { Model } from 'mongoose';
import { getAuthConfig } from '../config/auth.config.js';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Role } from '../enums/role.enum.js';
import { Teacher, type TeacherDocument } from '../teachers/schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import type { TeacherChangePasswordDto } from './dto/teacher-change-password.dto.js';
import type { TeacherForgotPasswordDto } from './dto/teacher-forgot-password.dto.js';
import type { TeacherLoginDto } from './dto/teacher-login.dto.js';
import type { TeacherResetPasswordDto } from './dto/teacher-reset-password.dto.js';

export const TEACHER_COOKIE_NAME = 'eduflow_teacher_token';
export const TEACHER_COOKIE_MAX_AGE = 24 * 60 * 60 * 1000; // 1 day

@Injectable()
export class TeacherAuthService {
  private readonly logger = new Logger(TeacherAuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Teacher.name)
    private readonly teacherModel: Model<TeacherDocument>,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly configService: ConfigService,
  ) {}

  async login(dto: TeacherLoginDto): Promise<{
    accessToken: string;
    user: {
      id: string;
      fullName: string;
      email: string;
      role: Role;
      teacherId: string | null;
      mustChangePassword?: boolean;
    };
  }> {
    const email = dto.email.trim().toLowerCase();
    const cleanPassword = dto.password?.trim() || '';

    const user = await this.userModel
      .findOne({ email, role: Role.TEACHER })
      .select('+passwordHash')
      .exec();

    if (!user) {
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenException(
        'Your teacher account has been deactivated. Please contact the administrator.',
      );
    }

    const valid =
      (await bcrypt.compare(cleanPassword, user.passwordHash)) ||
      (await bcrypt.compare(dto.password, user.passwordHash));

    if (!valid) {
      throw new UnauthorizedException('Invalid email or password');
    }

    const cfg = getAuthConfig(this.configService);
    let mustChangePassword = Boolean(
      user.mustChangePassword || user.lastLoginAt === null,
    );

    if (dto.newPassword) {
      user.passwordHash = await bcrypt.hash(
        dto.newPassword,
        cfg.bcryptSaltRounds,
      );
      user.mustChangePassword = false;
      mustChangePassword = false;
    }

    user.lastLoginAt = new Date();
    await user.save();

    const payload: AuthenticatedUser = {
      sub: user.id,
      email: user.email,
      fullName: user.fullName,
      role: user.role,
    };

    const accessToken = await this.jwtService.signAsync({ ...payload, jti: randomUUID() }, {
      secret: cfg.jwtSecret,
      expiresIn: '1d',
    });

    return {
      accessToken,
      user: {
        id: user.id,
        fullName: user.fullName,
        email: user.email,
        role: user.role,
        teacherId: user.teacherId ?? null,
        mustChangePassword,
      },
    };
  }

  async me(userId: string) {
    const user = await this.userModel
      .findOne({ id: userId, role: Role.TEACHER, isActive: true })
      .lean<User>()
      .exec();

    if (!user) {
      throw new UnauthorizedException(
        'Teacher account has been removed or deactivated',
      );
    }

    let teacherProfile = null;
    if (user.teacherId) {
      teacherProfile = await this.teacherModel
        .findOne({ id: user.teacherId })
        .lean()
        .exec();
    }

    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      teacherId: user.teacherId ?? null,
      mustChangePassword: Boolean(user.mustChangePassword),
      teacher: teacherProfile,
    };
  }

  async changePassword(
    userId: string,
    dto: TeacherChangePasswordDto,
  ): Promise<{ message: string }> {
    const user = await this.userModel
      .findOne({ id: userId, role: Role.TEACHER })
      .select('+passwordHash')
      .exec();

    if (!user) {
      throw new NotFoundException('User not found');
    }

    if (dto.currentPassword) {
      const match = await bcrypt.compare(dto.currentPassword, user.passwordHash);
      if (!match) {
        throw new BadRequestException('Current password is incorrect');
      }
    }

    const cfg = getAuthConfig(this.configService);
    user.passwordHash = await bcrypt.hash(dto.newPassword, cfg.bcryptSaltRounds);
    user.mustChangePassword = false;
    await user.save();

    return { message: 'Password updated successfully' };
  }

  async forgotPassword(
    dto: TeacherForgotPasswordDto,
  ): Promise<{ message: string; devResetUrl?: string }> {
    const email = dto.email.trim().toLowerCase();
    const cfg = getAuthConfig(this.configService);

    const safeMessage =
      'If a teacher account with that email exists, a password reset link has been sent.';

    const user = await this.userModel
      .findOne({ email, role: Role.TEACHER, isActive: true })
      .select('+resetPasswordToken +resetPasswordExpires')
      .exec();

    if (!user) {
      return { message: safeMessage };
    }

    const token = randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 60 * 60 * 1000); // 1 hour

    user.resetPasswordToken = token;
    user.resetPasswordExpires = expiresAt;
    await user.save();

    const resetUrl = `${cfg.frontendUrl}/teacher/reset-password?token=${token}`;

    this.logger.log(
      `[Teacher] Password reset link for ${email}: ${resetUrl}`,
    );

    return {
      message: safeMessage,
      ...(process.env.NODE_ENV !== 'production' ? { devResetUrl: resetUrl } : {}),
    };
  }

  async validateResetToken(token: string): Promise<boolean> {
    const now = new Date();
    const user = await this.userModel
      .findOne({
        resetPasswordToken: token,
        resetPasswordExpires: { $gt: now },
        role: Role.TEACHER,
      })
      .lean()
      .exec();
    return Boolean(user);
  }

  async resetPassword(
    dto: TeacherResetPasswordDto,
  ): Promise<{ message: string }> {
    const now = new Date();

    const user = await this.userModel
      .findOne({
        resetPasswordToken: dto.token,
        resetPasswordExpires: { $gt: now },
        role: Role.TEACHER,
      })
      .select('+passwordHash +resetPasswordToken +resetPasswordExpires')
      .exec();

    if (!user) {
      throw new NotFoundException('Invalid or expired password reset link');
    }

    const cfg = getAuthConfig(this.configService);
    user.passwordHash = await bcrypt.hash(dto.newPassword, cfg.bcryptSaltRounds);
    user.resetPasswordToken = null;
    user.resetPasswordExpires = null;
    await user.save();

    return { message: 'Password reset successful' };
  }
}
