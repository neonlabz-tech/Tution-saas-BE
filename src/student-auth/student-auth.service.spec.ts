import bcrypt from 'bcryptjs';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../enums/role.enum.js';
import { StudentAuthService } from './student-auth.service.js';

function createChain<T>(result: T) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

describe('StudentAuthService', () => {
  let service: StudentAuthService;
  let userModel: Record<string, ReturnType<typeof vi.fn>>;
  let studentModel: Record<string, ReturnType<typeof vi.fn>>;
  let notificationModel: Record<string, ReturnType<typeof vi.fn>>;
  let moduleModel: Record<string, ReturnType<typeof vi.fn>>;
  let teacherModel: Record<string, ReturnType<typeof vi.fn>>;
  let onlineClassModel: Record<string, ReturnType<typeof vi.fn>>;
  let noticeModel: Record<string, ReturnType<typeof vi.fn>>;
  let paymentModel: Record<string, ReturnType<typeof vi.fn>>;
  let transactionModel: Record<string, ReturnType<typeof vi.fn>>;
  let attendanceModel: Record<string, ReturnType<typeof vi.fn>>;
  let batchModel: Record<string, ReturnType<typeof vi.fn>>;
  let settingsModel: Record<string, ReturnType<typeof vi.fn>>;
  let notificationsService: { getNotifications: ReturnType<typeof vi.fn> };

  beforeEach(() => {
    userModel = { findOne: vi.fn() };
    studentModel = { findOne: vi.fn() };
    notificationModel = { create: vi.fn() };
    moduleModel = { find: vi.fn() };
    teacherModel = { find: vi.fn() };
    onlineClassModel = { find: vi.fn() };
    noticeModel = { find: vi.fn() };
    paymentModel = { find: vi.fn() };
    transactionModel = { find: vi.fn() };
    attendanceModel = { find: vi.fn() };
    batchModel = { find: vi.fn() };
    settingsModel = { findOne: vi.fn() };
    notificationsService = {
      getNotifications: vi.fn().mockResolvedValue({ items: [], unreadCount: 0 }),
    };

    const jwtService = {
      signAsync: vi.fn().mockResolvedValue('signed-student-jwt'),
    } as unknown as JwtService;

    const configService = {
      get: vi.fn((key: string) => {
        if (key === 'JWT_SECRET') return 'test-secret-must-be-at-least-32-chars!!';
        if (key === 'BCRYPT_SALT_ROUNDS') return 4;
        return undefined;
      }),
    } as unknown as ConfigService;

    service = new StudentAuthService(
      userModel as never,
      studentModel as never,
      notificationModel as never,
      {} as never,
      jwtService,
      configService,
      undefined,
      moduleModel as never,
      teacherModel as never,
      onlineClassModel as never,
      noticeModel as never,
      paymentModel as never,
      transactionModel as never,
      attendanceModel as never,
      batchModel as never,
      settingsModel as never,
      notificationsService as never,
    );
  });

  it('does not flag mustChangePassword on first login for self-registered student', async () => {
    const hash = await bcrypt.hash('MyPass123!', 4);
    const userDoc = {
      id: 'STU-USR-031',
      fullName: 'Geerthiga',
      email: 'geerthiganeonlabz@gmail.com',
      role: Role.STUDENT,
      isActive: true,
      studentId: 'STU-2026-031',
      mustChangePassword: false,
      lastLoginAt: null as Date | null,
      passwordHash: hash,
      save: vi.fn().mockResolvedValue(undefined),
    };
    userModel.findOne.mockReturnValue(createChain(userDoc));

    const res = await service.login({
      email: 'geerthiganeonlabz@gmail.com',
      password: 'MyPass123!',
    });

    expect(res.user.mustChangePassword).toBe(false);
    expect(userDoc.save).toHaveBeenCalledTimes(1);
  });

  it('returns mustChangePassword=true when admin-created temporary password is used', async () => {
    const hash = await bcrypt.hash('Stu@123456', 4);
    const userDoc = {
      id: 'STU-USR-032',
      fullName: 'Rocky',
      email: 'rocky@mail.lk',
      role: Role.STUDENT,
      isActive: true,
      studentId: 'STU-2026-032',
      mustChangePassword: true,
      lastLoginAt: null as Date | null,
      passwordHash: hash,
      save: vi.fn().mockResolvedValue(undefined),
    };
    userModel.findOne.mockReturnValue(createChain(userDoc));

    const res = await service.login({
      email: 'rocky@mail.lk',
      password: 'Stu@123456',
    });

    expect(res.user.mustChangePassword).toBe(true);
  });

  it('returns only the student own real data from getPortalData', async () => {
    userModel.findOne.mockReturnValue(
      createChain({
        id: 'STU-USR-031',
        role: Role.STUDENT,
        isActive: true,
        studentId: 'STU-2026-031',
      }),
    );
    settingsModel.findOne.mockReturnValue(
      createChain({ institute: { name: 'Bright Future' } }),
    );
    studentModel.findOne.mockReturnValue(
      createChain({
        id: 'STU-2026-031',
        ref: 'ref031',
        fullName: 'Geerthiga',
        email: 'geerthiganeonlabz@gmail.com',
        phone: '0771234567',
        dob: '2007-01-01',
        address: 'Colombo',
        guardianName: 'Parent',
        guardianPhone: '0777654321',
        batch: '2028 maths',
        moduleIds: ['mod_ae409409'],
        enrollmentDate: '2026-12-01',
        status: 'active',
      }),
    );
    moduleModel.find.mockReturnValue(
      createChain([
        {
          id: 'mod_ae409409',
          code: 'MTH-101',
          name: 'Pure Mathematics',
          description: 'Core maths',
          fee: 7500,
          duration: '6 months',
          teacherId: null,
          batches: ['2028 maths'],
          status: 'active',
        },
      ]),
    );
    onlineClassModel.find.mockReturnValue(createChain([]));
    noticeModel.find.mockReturnValue(createChain([]));
    paymentModel.find.mockReturnValue(createChain([]));
    transactionModel.find.mockReturnValue(createChain([]));
    attendanceModel.find.mockReturnValue(createChain([]));

    const portal = await service.getPortalData({
      sub: 'STU-USR-031',
      email: 'geerthiganeonlabz@gmail.com',
      fullName: 'Geerthiga',
      role: Role.STUDENT,
    });

    expect(portal.linked).toBe(true);
    expect(portal.modules).toHaveLength(1);
    expect(portal.modules[0].name).toBe('Pure Mathematics');
    expect(portal.payments).toEqual([]);
    expect(portal.paymentSummary).toEqual({
      totalFees: 7500,
      paid: 0,
      outstanding: 7500,
    });
    expect(portal.attendanceSummary.total).toBe(0);
    expect(portal.attendanceRecords).toEqual([]);
  });
});
