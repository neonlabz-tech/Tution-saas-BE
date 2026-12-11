import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { getModelToken } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import bcrypt from 'bcryptjs';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { vi } from 'vitest';
import { Role } from '../enums/role.enum.js';
import { Notification } from '../notifications/schemas/notification.schema.js';
import { User } from '../users/schemas/user.schema.js';
import { AuthService } from './auth.service.js';
import { LoginDto } from './dto/login.dto.js';
import { MailService } from './mail.service.js';

function mockChain<T>(result: T) {
  return {
    select: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

describe('AuthService', () => {
  let service: AuthService;
  let userModel: Record<string, ReturnType<typeof vi.fn>>;
  let notificationModel: Record<string, ReturnType<typeof vi.fn>>;
  let jwtService: { signAsync: ReturnType<typeof vi.fn> };
  let mailService: { sendPasswordResetEmail: ReturnType<typeof vi.fn> };
  let configValues: Record<string, string>;

  beforeEach(async () => {
    configValues = {
      JWT_SECRET: 'test-secret',
      JWT_EXPIRES_IN: '7d',
      AUTH_ALLOW_REGISTRATION: 'true',
      INSTITUTE_NAME: 'Bright Future Institute',
      FRONTEND_URL: 'http://localhost:5173',
    };

    userModel = {
      countDocuments: vi.fn(),
      findOne: vi.fn(),
      find: vi.fn(),
      create: vi.fn(),
    };
    notificationModel = {
      create: vi.fn().mockResolvedValue({}),
    };
    jwtService = {
      signAsync: vi.fn().mockResolvedValue('signed-jwt-token'),
    };
    mailService = {
      sendPasswordResetEmail: vi.fn().mockResolvedValue({ delivered: true }),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: getModelToken(User.name), useValue: userModel },
        { provide: getModelToken(Notification.name), useValue: notificationModel },
        { provide: JwtService, useValue: jwtService },
        { provide: MailService, useValue: mailService },
        {
          provide: ConfigService,
          useValue: {
            get: vi.fn((key: string) => configValues[key]),
          },
        },
      ],
    }).compile();

    service = module.get<AuthService>(AuthService);
  });

  it('returns login configuration', async () => {
    const cfg = await service.getLoginConfig();

    expect(cfg).toEqual({
      authEnabled: true,
      loginMethods: ['password'],
      allowSelfRegistration: true,
      passwordMinLength: 8,
      tokenType: 'Bearer',
      tokenExpiresIn: '7d',
      instituteName: 'Bright Future Institute',
      instituteLogo: null,
      roles: Object.values(Role),
    });
  });

  describe('login', () => {
    it('authenticates valid user and returns Bearer token', async () => {
      const passwordHash = await bcrypt.hash('Admin@123', 4);
      const userDoc = {
        id: 'USR-001',
        fullName: 'Amara Perera',
        email: 'amara@brightfuture.lk',
        passwordHash,
        role: Role.ADMIN,
        isActive: true,
        lastLoginAt: null as Date | null,
        save: vi.fn().mockResolvedValue(undefined),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.login({
        email: 'Amara@brightfuture.lk',
        password: 'Admin@123',
      });

      expect(userDoc.save).toHaveBeenCalled();
      expect(jwtService.signAsync).toHaveBeenCalledWith({
        jti: expect.any(String),
        sub: 'USR-001',
        email: 'amara@brightfuture.lk',
        fullName: 'Amara Perera',
        role: Role.ADMIN,
      });
      expect(res.accessToken).toBe('signed-jwt-token');
      expect(res.user.email).toBe('amara@brightfuture.lk');
    });

    it('throws UnauthorizedException for wrong password', async () => {
      const passwordHash = await bcrypt.hash('Admin@123', 4);
      userModel.findOne.mockReturnValue(
        mockChain({
          id: 'USR-001',
          email: 'amara@brightfuture.lk',
          passwordHash,
          isActive: true,
        }),
      );

      await expect(
        service.login({ email: 'amara@brightfuture.lk', password: 'WrongPassword' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('throws ForbiddenException when account is inactive', async () => {
      userModel.findOne.mockReturnValue(
        mockChain({
          id: 'USR-001',
          email: 'amara@brightfuture.lk',
          passwordHash: 'hash',
          isActive: false,
        }),
      );

      await expect(
        service.login({ email: 'amara@brightfuture.lk', password: 'Admin@123' }),
      ).rejects.toThrow(ForbiddenException);
    });

    it('rejects Role.STUDENT accounts on staff/admin login', async () => {
      const passwordHash = await bcrypt.hash('Student@123', 4);
      userModel.findOne.mockReturnValue(
        mockChain({
          id: 'USR-010',
          email: 'student@brightfuture.lk',
          passwordHash,
          role: Role.STUDENT,
          isActive: true,
        }),
      );

      await expect(
        service.login({ email: 'student@brightfuture.lk', password: 'Student@123' }),
      ).rejects.toThrow(UnauthorizedException);
    });

    it('locks out and returns 429 after 5 failed login attempts', async () => {
      const passwordHash = await bcrypt.hash('Admin@123', 4);
      userModel.findOne.mockReturnValue(
        mockChain({
          id: 'USR-001',
          email: 'locked@brightfuture.lk',
          passwordHash,
          isActive: true,
        }),
      );

      // 5 consecutive failed attempts
      for (let i = 0; i < 5; i++) {
        await expect(
          service.login({ email: 'locked@brightfuture.lk', password: 'WrongPassword' }),
        ).rejects.toThrow(UnauthorizedException);
      }

      // 6th attempt should be locked out with HTTP 429
      let thrownError: any;
      try {
        await service.login({ email: 'locked@brightfuture.lk', password: 'WrongPassword' });
      } catch (err) {
        thrownError = err;
      }

      expect(thrownError).toBeInstanceOf(HttpException);
      expect(thrownError.getStatus()).toBe(HttpStatus.TOO_MANY_REQUESTS);
      const resp = thrownError.getResponse();
      expect(resp.retryAfter).toBeDefined();
      expect(resp.message).toContain('Too many failed login attempts');
    });
  });

  describe('register', () => {
    it('creates user with sequential USR-XXX id and returns token', async () => {
      userModel.findOne.mockReturnValue(mockChain(null));
      userModel.find.mockReturnValue(mockChain([{ id: 'USR-001' }]));
      userModel.create.mockImplementation(async (doc) => doc);

      const res = await service.register({
        fullName: 'Kajaluxmy Kanesarasa',
        email: 'kajal@brightfuture.lk',
        password: 'Password@123',
      });

      expect(userModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'USR-002',
          email: 'kajal@brightfuture.lk',
          role: Role.ADMIN,
        }),
      );
      expect(res.accessToken).toBe('signed-jwt-token');
    });

    it('creates notification when student registers', async () => {
      userModel.findOne.mockReturnValue(mockChain(null));
      userModel.find.mockReturnValue(mockChain([{ id: 'USR-001' }]));
      userModel.create.mockImplementation(async (doc) => doc);

      await service.register({
        fullName: 'Online Student',
        email: 'student@gmail.com',
        password: 'Password@123',
        role: Role.STUDENT,
      });

      expect(notificationModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: 'student',
          title: 'New Student Registration: Online Student',
          link: '/dashboard/students',
        }),
      );
    });

    it('throws ConflictException on duplicate email', async () => {
      userModel.findOne.mockReturnValue(mockChain({ id: 'USR-001' }));

      await expect(
        service.register({
          fullName: 'Dup User',
          email: 'amara@brightfuture.lk',
          password: 'Password@123',
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('throws ForbiddenException when self-registration is disabled', async () => {
      configValues.AUTH_ALLOW_REGISTRATION = 'false';

      await expect(
        service.register({
          fullName: 'New User',
          email: 'new@brightfuture.lk',
          password: 'Password@123',
        }),
      ).rejects.toThrow(ForbiddenException);
    });
  });

  describe('getProfile & changePassword', () => {
    it('returns profile or throws NotFoundException', async () => {
      userModel.findOne.mockReturnValueOnce(mockChain(null));
      await expect(service.getProfile('USR-999')).rejects.toThrow(
        NotFoundException,
      );
    });

    it('updates password hash when current password matches', async () => {
      const oldHash = await bcrypt.hash('OldPass@123', 4);
      const userDoc = {
        id: 'USR-001',
        passwordHash: oldHash,
        save: vi.fn().mockResolvedValue(undefined),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.changePassword('USR-001', {
        currentPassword: 'OldPass@123',
        newPassword: 'NewPass@123',
      });

      expect(res).toEqual({ updated: true });
      expect(userDoc.save).toHaveBeenCalled();
      expect(await bcrypt.compare('NewPass@123', userDoc.passwordHash)).toBe(
        true,
      );
    });
  });

  describe('forgotPassword', () => {
    it('generates token and calls mail service for active admin', async () => {
      const userDoc = {
        id: 'USR-001',
        fullName: 'Admin User',
        email: 'admin@brightfuture.lk',
        role: Role.ADMIN,
        isActive: true,
        resetPasswordToken: null as string | null,
        resetPasswordExpires: null as Date | null,
        save: vi.fn().mockResolvedValue(undefined),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.forgotPassword({ email: 'ADMIN@brightfuture.lk' });

      expect(res.message).toContain('If an administrator account with that email exists');
      expect(userDoc.resetPasswordToken).toBeTruthy();
      expect(userDoc.resetPasswordExpires).toBeInstanceOf(Date);
      expect(userDoc.save).toHaveBeenCalled();
      expect(mailService.sendPasswordResetEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'admin@brightfuture.lk',
          fullName: 'Admin User',
          resetUrl: expect.stringContaining('/reset-password?token='),
        }),
      );
    });

    it('generates token and calls mail service for active teacher', async () => {
      const userDoc = {
        id: 'USR-010',
        fullName: 'Teacher User',
        email: 'teacher@brightfuture.lk',
        role: Role.TEACHER,
        isActive: true,
        resetPasswordToken: null as string | null,
        resetPasswordExpires: null as Date | null,
        save: vi.fn().mockResolvedValue(undefined),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.forgotPassword({ email: 'teacher@brightfuture.lk' });

      expect(res.message).toContain('If an administrator account with that email exists');
      expect(userDoc.resetPasswordToken).toBeTruthy();
      expect(mailService.sendPasswordResetEmail).toHaveBeenCalledWith(
        expect.objectContaining({
          to: 'teacher@brightfuture.lk',
          fullName: 'Teacher User',
          resetUrl: expect.stringContaining('portal=teacher'),
        }),
      );
    });

    it('does not issue token or send email for non-admin user', async () => {
      const userDoc = {
        id: 'USR-002',
        fullName: 'Student User',
        email: 'student@brightfuture.lk',
        role: Role.STUDENT,
        isActive: true,
        save: vi.fn(),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.forgotPassword({ email: 'student@brightfuture.lk' });

      expect(res.message).toContain('If an administrator account with that email exists');
      expect(userDoc.save).not.toHaveBeenCalled();
      expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });

    it('returns safe message when user is not found', async () => {
      userModel.findOne.mockReturnValue(mockChain(null));

      const res = await service.forgotPassword({ email: 'unknown@brightfuture.lk' });

      expect(res.message).toContain('If an administrator account with that email exists');
      expect(mailService.sendPasswordResetEmail).not.toHaveBeenCalled();
    });
  });

  describe('resetPassword', () => {
    it('resets password when token is valid and not expired', async () => {
      const userDoc = {
        id: 'USR-001',
        passwordHash: 'oldHash',
        resetPasswordToken: 'valid-token',
        resetPasswordExpires: new Date(Date.now() + 100000),
        save: vi.fn().mockResolvedValue(undefined),
      };
      userModel.findOne.mockReturnValue(mockChain(userDoc));

      const res = await service.resetPassword({
        token: 'valid-token',
        newPassword: 'newSecretPassword123',
      });

      expect(res.message).toContain('Password has been reset successfully');
      expect(userDoc.passwordHash).not.toBe('oldHash');
      expect(userDoc.resetPasswordToken).toBeNull();
      expect(userDoc.resetPasswordExpires).toBeNull();
      expect(userDoc.save).toHaveBeenCalled();
    });

    it('throws BadRequestException when token is invalid or expired', async () => {
      userModel.findOne.mockReturnValue(mockChain(null));

      await expect(
        service.resetPassword({
          token: 'expired-or-invalid-token',
          newPassword: 'newSecretPassword123',
        }),
      ).rejects.toThrow(BadRequestException);
    });

    it('throws BadRequestException when new password does not meet min length', async () => {
      await expect(
        service.resetPassword({
          token: 'valid-token',
          newPassword: 'short',
        }),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('LoginDto validation', () => {
    it('allows existing valid passwords without complexity rules', async () => {
      const dto = plainToInstance(LoginDto, {
        email: 'admin@gmil.com',
        password: '123',
      });
      const errors = await validate(dto);
      expect(errors).toHaveLength(0);
    });

    it('requires valid email and non-empty password', async () => {
      const dto = plainToInstance(LoginDto, {
        email: 'not-an-email',
        password: '',
      });
      const errors = await validate(dto);
      expect(errors.map((e) => e.property)).toEqual(['email', 'password']);
    });
  });
});
