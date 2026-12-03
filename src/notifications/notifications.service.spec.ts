import { NotFoundException } from '@nestjs/common';
import { getModelToken } from '@nestjs/mongoose';
import { Test, type TestingModule } from '@nestjs/testing';
import { vi } from 'vitest';
import { Role } from '../enums/role.enum.js';
import {
  ClassStatus,
  ModuleStatus,
  TxType,
} from '../enums/status.enum.js';
import { Transaction } from '../finance/schemas/transaction.schema.js';
import { CourseModule } from '../modules/schemas/module.schema.js';
import { OnlineClass } from '../online-classes/schemas/online-class.schema.js';
import { Settings } from '../settings/schemas/settings.schema.js';
import { Student } from '../students/schemas/student.schema.js';
import { NotificationsService } from './notifications.service.js';
import { Notification } from './schemas/notification.schema.js';

function mockChain<T>(result: T) {
  return {
    sort: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(result),
  };
}

describe('NotificationsService', () => {
  let service: NotificationsService;
  let notificationModel: Record<string, ReturnType<typeof vi.fn>>;
  let onlineClassModel: Record<string, ReturnType<typeof vi.fn>>;
  let studentModel: Record<string, ReturnType<typeof vi.fn>>;
  let moduleModel: Record<string, ReturnType<typeof vi.fn>>;
  let transactionModel: Record<string, ReturnType<typeof vi.fn>>;
  let settingsModel: Record<string, ReturnType<typeof vi.fn>>;

  beforeEach(async () => {
    notificationModel = {
      find: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      updateOne: vi.fn(),
      updateMany: vi.fn(),
      deleteOne: vi.fn(),
      deleteMany: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 0 }) }),
    };
    onlineClassModel = { find: vi.fn() };
    studentModel = { find: vi.fn() };
    moduleModel = { find: vi.fn() };
    transactionModel = { find: vi.fn() };
    settingsModel = { findOne: vi.fn() };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        NotificationsService,
        { provide: getModelToken(Notification.name), useValue: notificationModel },
        { provide: getModelToken(OnlineClass.name), useValue: onlineClassModel },
        { provide: getModelToken(Student.name), useValue: studentModel },
        { provide: getModelToken(CourseModule.name), useValue: moduleModel },
        { provide: getModelToken(Transaction.name), useValue: transactionModel },
        { provide: getModelToken(Settings.name), useValue: settingsModel },
      ],
    }).compile();

    service = module.get<NotificationsService>(NotificationsService);
  });

  it('aggregates persisted notifications, upcoming classes, and overdue balances (no notice alerts)', async () => {
    notificationModel.find.mockReturnValue(
      mockChain([
        {
          id: 'notif_1',
          type: 'system',
          title: 'Welcome Admin',
          subtitle: 'System ready',
          link: '/dashboard',
          read: false,
          recipientId: null,
        },
      ]),
    );
    onlineClassModel.find.mockReturnValue(
      mockChain([
        {
          id: 'cls_1',
          title: 'Physics Live',
          start: '2099-12-31T10:00',
          status: ClassStatus.SCHEDULED,
        },
      ]),
    );
    studentModel.find.mockReturnValue(
      mockChain([
        { id: 'STU-1', status: 'active', moduleIds: ['mod_1'] },
      ]),
    );
    moduleModel.find.mockReturnValue(
      mockChain([{ id: 'mod_1', fee: 150000, status: ModuleStatus.ACTIVE }]),
    );
    transactionModel.find.mockReturnValue(
      mockChain([
        {
          id: 'tx_1',
          type: TxType.INCOME,
          category: 'Tuition fees',
          studentId: 'STU-1',
          amount: 10000,
        },
      ]),
    );
    settingsModel.findOne.mockReturnValue(
      mockChain({
        notifications: {
          payments: true,
          overdue: true,
          absence: false,
          classes: true,
          notices: true,
        },
      }),
    );

    const res = await service.getNotifications();

    expect(res.items).toHaveLength(3);
    expect(res.unreadCount).toBe(3);
    expect(res.items.map((i) => i.type)).toEqual(['system', 'class', 'payment']);
  });

  it('generates notifications for student registered today and payment received today', async () => {
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;

    notificationModel.find.mockReturnValue(mockChain([]));
    onlineClassModel.find.mockReturnValue(mockChain([]));
    studentModel.find.mockReturnValue(
      mockChain([
        {
          id: 'STU-99',
          fullName: 'John Doe',
          batch: '2026 A/L',
          enrollmentDate: today,
          status: 'active',
          moduleIds: [],
        },
      ]),
    );
    moduleModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(
      mockChain([
        {
          id: 'tx_pay_today',
          type: TxType.INCOME,
          category: 'Tuition fees',
          studentId: 'STU-99',
          amount: 5000,
          date: today,
        },
      ]),
    );
    settingsModel.findOne.mockReturnValue(
      mockChain({
        notifications: {
          payments: true,
          overdue: false,
          absence: false,
          classes: false,
          notices: false,
        },
      }),
    );

    const res = await service.getNotifications();
    const studentNotif = res.items.find((i) => i.type === 'student');
    const paymentNotif = res.items.find((i) => i.id === 'pay_rec_tx_pay_today');

    expect(studentNotif).toBeDefined();
    expect(studentNotif?.title).toBe('New Student Registration: John Doe');
    expect(paymentNotif).toBeDefined();
    expect(paymentNotif?.title).toBe('Payment received: LKR 5,000');
  });

  it('creates, marks as read, marks all as read, and deletes notifications', async () => {
    notificationModel.create.mockResolvedValue({
      id: 'notif_new',
      type: 'system',
      title: 'Backup done',
      subtitle: 'Nightly',
      link: '/dashboard',
      read: false,
    });
    const created = await service.create({
      title: 'Backup done',
      subtitle: 'Nightly',
    });
    expect(created.title).toBe('Backup done');

    notificationModel.findOne.mockReturnValueOnce(
      mockChain({ id: 'notif_new', read: false }),
    );
    notificationModel.updateOne.mockReturnValue(mockChain({ modifiedCount: 1 }));
    expect(await service.markAsRead('notif_new')).toEqual({
      id: 'notif_new',
      read: true,
    });
    expect(notificationModel.updateOne).toHaveBeenCalledTimes(1);

    // Already read -> skips unnecessary DB update
    notificationModel.findOne.mockReturnValueOnce(
      mockChain({ id: 'notif_new', read: true }),
    );
    expect(await service.markAsRead('notif_new')).toEqual({
      id: 'notif_new',
      read: true,
    });
    expect(notificationModel.updateOne).toHaveBeenCalledTimes(1);

    // Dynamic notification -> creates read receipt
    notificationModel.findOne.mockReturnValueOnce(mockChain(null));
    notificationModel.create.mockResolvedValue({ id: 'ntc_1', read: true });
    expect(await service.markAsRead('ntc_1')).toEqual({
      id: 'ntc_1',
      read: true,
    });

    notificationModel.find.mockReturnValue(
      mockChain([{ id: 'notif_1', read: false, isReceipt: false }]),
    );
    onlineClassModel.find.mockReturnValue(mockChain([]));
    studentModel.find.mockReturnValue(mockChain([]));
    moduleModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(mockChain([]));
    settingsModel.findOne.mockReturnValue(mockChain(null));
    notificationModel.updateMany.mockReturnValue(
      mockChain({ modifiedCount: 1 }),
    );
    expect(await service.markAllAsRead()).toEqual({ updatedCount: 1 });

    notificationModel.deleteOne.mockReturnValue(mockChain({ deletedCount: 1 }));
    expect(await service.remove('notif_new')).toEqual({
      deleted: true,
      id: 'notif_new',
    });
  });

  it('throws NotFoundException when deleting missing notification', async () => {
    notificationModel.deleteOne.mockReturnValue(mockChain({ deletedCount: 0 }));
    await expect(service.remove('missing')).rejects.toThrow(NotFoundException);
  });

  it('scopes notifications strictly to the authenticated student (never returns admin alerts)', async () => {
    studentModel.findOne = vi.fn().mockReturnValue(
      mockChain({
        id: 'STU-2026-031',
        email: 'student31@mail.lk',
        batch: '2028 maths',
        moduleIds: ['mod_ae409409'],
      }),
    );
    notificationModel.find
      .mockReturnValueOnce(
        mockChain([
          {
            id: 'notif_stu_approved_STU-2026-031',
            type: 'student',
            title: 'Registration Approved & Welcome!',
            subtitle: 'Your account (STU-2026-031) for 2028 maths has been verified.',
            link: '/student',
            read: false,
            recipientId: 'STU-2026-031',
          },
        ]),
      )
      .mockReturnValueOnce(mockChain([]));
    onlineClassModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(mockChain([]));

    const res = await service.getNotifications({
      sub: 'STU-USR-031',
      email: 'student31@mail.lk',
      fullName: 'Student 31',
      role: Role.STUDENT,
    });

    expect(res.items).toHaveLength(1);
    expect(res.items[0].id).toBe('notif_stu_approved_STU-2026-031');
    expect(res.unreadCount).toBe(1);
  });

  it('does not create duplicate verification notification when notif_stu_reg_ already exists', async () => {
    const regTime = new Date('2026-12-01T02:08:00.000Z');
    notificationModel.find.mockReturnValue(
      mockChain([
        {
          id: 'notif_stu_reg_STU-2026-031',
          type: 'student',
          title: 'Student Verification Required: QA Student Test',
          subtitle: 'QA Student Test awaiting verification',
          link: '/dashboard/students?status=pending',
          read: false,
          recipientId: null,
          createdAt: regTime,
        },
      ]),
    );
    onlineClassModel.find.mockReturnValue(mockChain([]));
    studentModel.find.mockReturnValue(
      mockChain([
        {
          id: 'STU-2026-031',
          fullName: 'QA Student Test',
          batch: '2028 maths',
          enrollmentDate: '2026-12-01',
          status: 'pending',
          moduleIds: [],
          createdAt: regTime,
        },
      ]),
    );
    moduleModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(mockChain([]));
    settingsModel.findOne.mockReturnValue(mockChain(null));

    const res = await service.getNotifications();
    const verificationNotifs = res.items.filter((i) =>
      i.title.includes('Student Verification Required'),
    );
    expect(verificationNotifs).toHaveLength(1);
    expect(verificationNotifs[0].id).toBe('notif_stu_reg_STU-2026-031');
  });

  it('delivers persisted teacher notice notifications to matching student and admin', async () => {
    studentModel.findOne = vi.fn().mockReturnValue(
      mockChain({
        id: 'STU-TEST-1',
        email: 'student.test@example.com',
        batch: 'Batch A',
        moduleIds: [],
      }),
    );
    notificationModel.find
      .mockReturnValueOnce(
        mockChain([
          {
            id: 'notif_ntc_NTC-025_batch-a',
            type: 'notice',
            title: 'Exam Marks Released',
            subtitle: 'Teacher Notice (Teacher One) · Batch A',
            link: '/student',
            read: false,
            recipientId: null,
            targetRoles: [Role.STUDENT],
            targetBatch: 'Batch A',
            metadata: {
              noticeId: 'NTC-025',
              audience: 'student',
              attachment: { fileName: 'marks.xlsx', size: 2048, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
            },
          },
        ]),
      )
      .mockReturnValueOnce(mockChain([]));
    onlineClassModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(mockChain([]));

    const studentRes = await service.getNotifications({
      sub: 'STU-USR-1',
      email: 'student.test@example.com',
      fullName: 'Student One',
      role: Role.STUDENT,
    });

    expect(studentRes.items).toHaveLength(1);
    expect(studentRes.items[0]).toMatchObject({
      id: 'notif_ntc_NTC-025_batch-a',
      type: 'notice',
      title: 'Exam Marks Released',
      read: false,
      metadata: expect.objectContaining({
        noticeId: 'NTC-025',
        attachment: expect.objectContaining({ fileName: 'marks.xlsx' }),
      }),
    });

    notificationModel.find.mockReturnValue(
      mockChain([
        {
          id: 'notif_ntc_NTC-025_batch-a',
          type: 'notice',
          title: 'Exam Marks Released',
          link: '/student',
          read: false,
          recipientId: null,
          targetRoles: [Role.STUDENT],
        },
        {
          id: 'notif_ntc_admin_NTC-025',
          type: 'notice',
          title: 'Teacher notice: Exam Marks Released',
          subtitle: 'Teacher One · Batch A',
          link: '/dashboard/notices',
          read: false,
          recipientId: null,
          targetRoles: [Role.ADMIN, Role.SUPER_ADMIN],
          metadata: {
            noticeId: 'NTC-025',
            audience: 'admin',
            attachment: { fileName: 'marks.xlsx', size: 2048, mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' },
          },
        },
      ]),
    );
    onlineClassModel.find.mockReturnValue(mockChain([]));
    studentModel.find.mockReturnValue(mockChain([]));
    moduleModel.find.mockReturnValue(mockChain([]));
    transactionModel.find.mockReturnValue(mockChain([]));
    settingsModel.findOne.mockReturnValue(mockChain(null));

    const adminRes = await service.getNotifications();
    expect(adminRes.items).toHaveLength(1);
    expect(adminRes.items[0]).toMatchObject({
      id: 'notif_ntc_admin_NTC-025',
      type: 'notice',
      title: 'Teacher notice: Exam Marks Released',
      link: '/dashboard/notices',
      metadata: expect.objectContaining({
        noticeId: 'NTC-025',
        attachment: expect.objectContaining({ fileName: 'marks.xlsx' }),
      }),
    });
  });
});
