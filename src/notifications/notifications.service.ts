import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Role } from '../enums/role.enum.js';
import { ClassStatus, NoticeStatus, TxType } from '../enums/status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../finance/schemas/transaction.schema.js';
import {
  CourseModule,
  type CourseModuleDocument,
} from '../modules/schemas/module.schema.js';
import { Notice, type NoticeDocument } from '../notices/schemas/notice.schema.js';
import {
  OnlineClass,
  type OnlineClassDocument,
} from '../online-classes/schemas/online-class.schema.js';
import {
  Settings,
  type SettingsDocument,
} from '../settings/schemas/settings.schema.js';
import { Counter, type CounterDocument } from '../students/schemas/counter.schema.js';
import { Student, type StudentDocument } from '../students/schemas/student.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import { CreateNotificationDto } from './dto/create-notification.dto.js';
import {
  Notification,
  type NotificationDocument,
  type NotificationType,
} from './schemas/notification.schema.js';

export interface NotificationItem {
  id: string;
  type: NotificationType;
  title: string;
  subtitle: string;
  link: string;
  read: boolean;
  persisted: boolean;
  createdAt?: string | Date;
  metadata?: Record<string, any>;
}

function noticeAttachmentMeta(
  n: Pick<Notice, 'attachment' | 'attachmentExpired'>,
): { fileName: string; size: number; mimeType: string } | null {
  if (!n.attachment || n.attachmentExpired) return null;
  return {
    fileName: n.attachment.fileName,
    size: n.attachment.size,
    mimeType: n.attachment.mimeType,
  };
}

const pad = (n: number) => String(n).padStart(2, '0');

function toISODate(d: Date): string {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

function fmtTime(dt: string): string {
  const [h, m] = dt.slice(11, 16).split(':').map(Number);
  const ap = h >= 12 ? 'PM' : 'AM';
  return `${h % 12 || 12}:${pad(m || 0)} ${ap}`;
}

@Injectable()
export class NotificationsService {
  constructor(
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @InjectModel(OnlineClass.name)
    private readonly onlineClassModel: Model<OnlineClassDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(CourseModule.name)
    private readonly moduleModel: Model<CourseModuleDocument>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(Settings.name)
    private readonly settingsModel: Model<SettingsDocument>,
    @Optional()
    @InjectModel(Notice.name)
    private readonly noticeModel?: Model<NoticeDocument>,
    @Optional()
    @InjectModel(User.name)
    private readonly userModel?: Model<UserDocument>,
    @Optional()
    @InjectModel(Counter.name)
    private readonly counterModel?: Model<CounterDocument>,
  ) {}

  private async resolveStudentContext(user: AuthenticatedUser): Promise<{
    student: Student | null;
    userId: string;
  }> {
    let studentId: string | null = null;
    let email = user.email?.toLowerCase() ?? '';

    if (this.userModel) {
      const userDoc = await this.userModel
        .findOne({
          $or: [
            { id: user.sub, role: Role.STUDENT },
            ...(email ? [{ email, role: Role.STUDENT }] : []),
          ],
        })
        .select('studentId email')
        .lean<{ studentId?: string | null; email?: string }>()
        .exec();
      studentId = userDoc?.studentId ?? null;
      if (userDoc?.email) email = userDoc.email.toLowerCase();
    }

    const student = studentId
      ? await this.studentModel.findOne({ id: studentId }).lean<Student>().exec()
      : email
        ? await this.studentModel.findOne({ email }).lean<Student>().exec()
        : null;

    return { student, userId: user.sub };
  }

  private async getStudentNotifications(
    user: AuthenticatedUser,
  ): Promise<{ items: NotificationItem[]; unreadCount: number }> {
    const { student, userId } = await this.resolveStudentContext(user);
    if (!student) {
      return { items: [], unreadCount: 0 };
    }

    const now = new Date();
    const today = toISODate(now);
    const tenDaysAgo = new Date(now);
    tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);
    const tenDaysAgoISO = toISODate(tenDaysAgo);
    const thirtyDaysAgo = new Date(now);
    thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);

    const targetIds = Array.from(new Set([student.id, userId].filter(Boolean)));
    const enrolledModuleIds = student.moduleIds ?? [];

    const [persistedDocs, receiptDocs, notices, classes, transactions] =
      await Promise.all([
        this.notificationModel
          .find({
            isReceipt: { $ne: true },
            $and: [
              {
                $or: [
                  { createdAt: { $gte: thirtyDaysAgo } },
                  { createdAt: { $exists: false } },
                ],
              },
              {
                $or: [
                  { recipientId: { $in: targetIds } },
                  { targetUserIds: { $in: targetIds } },
                  {
                    targetRoles: Role.STUDENT,
                    $and: [
                      {
                        $or: [
                          { targetUserIds: { $exists: false } },
                          { targetUserIds: { $size: 0 } },
                        ],
                      },
                      {
                        $or: [
                          { targetBatch: { $exists: false } },
                          { targetBatch: null },
                          { targetBatch: '' },
                          ...(student.batch ? [{ targetBatch: student.batch }] : []),
                        ],
                      },
                    ],
                  },
                ],
              },
            ],
          })
          .sort({ createdAt: -1 })
          .limit(30)
          .lean<Notification[]>()
          .exec(),
        this.notificationModel
          .find({
            isReceipt: true,
            recipientId: student.id,
          })
          .lean<Notification[]>()
          .exec(),
        this.noticeModel
          ? this.noticeModel
              .find({
                status: NoticeStatus.PUBLISHED,
                publishDate: { $lte: today },
                $and: [
                  {
                    $or: [
                      { expiresAt: { $gt: now } },
                      { expiresAt: { $exists: false }, expiryDate: { $gte: today } },
                      { expiresAt: null, expiryDate: { $gte: today } },
                    ],
                  },
                  {
                    $or: [
                      { allBatches: true },
                      { batches: { $size: 0 } },
                      ...(student.batch ? [{ batches: student.batch }] : []),
                    ],
                  },
                ],
              })
              .sort({ publishDate: -1, createdAt: -1 })
              .limit(50)
              .lean<Notice[]>()
              .exec()
          : Promise.resolve([]),
        enrolledModuleIds.length > 0
          ? this.onlineClassModel
              .find({
                moduleId: { $in: enrolledModuleIds },
                status: ClassStatus.SCHEDULED,
                start: { $gte: today },
              })
              .sort({ start: 1 })
              .limit(15)
              .lean<OnlineClass[]>()
              .exec()
          : Promise.resolve([]),
        this.transactionModel
          .find({
            studentId: student.id,
            type: TxType.INCOME,
            date: { $gte: tenDaysAgoISO, $lte: today },
          })
          .sort({ date: -1, createdAt: -1 })
          .limit(10)
          .lean<Transaction[]>()
          .exec(),
      ]);

    const readIds = new Set<string>();
    for (const r of receiptDocs) {
      if (!r.read) continue;
      if (r.metadata?.sourceId) readIds.add(String(r.metadata.sourceId));
      else readIds.add(r.id);
    }

    const noticeById = new Map(notices.map((n) => [n.id, n]));
    const persistedNoticeIds = new Set<string>();

    const items: NotificationItem[] = persistedDocs
      .filter((n) => {
        if (n.type === 'notice' && n.metadata?.noticeId) {
          const nid = String(n.metadata.noticeId);
          if (this.noticeModel && !noticeById.has(nid)) {
            return false;
          }
          persistedNoticeIds.add(nid);
        }
        return true;
      })
      .map((n) => {
        let metadata = n.metadata;
        if (n.type === 'notice' && metadata?.noticeId) {
          const liveNotice = noticeById.get(String(metadata.noticeId));
          if (liveNotice) {
            const attachment = noticeAttachmentMeta(liveNotice);
            metadata = {
              ...metadata,
              hasAttachment: Boolean(attachment),
              attachment,
            };
          }
        }
        return {
          id: n.id,
          type: n.type,
          title: n.title,
          subtitle: n.subtitle,
          link: n.link && n.link.startsWith('/student') ? n.link : '/student',
          read: Boolean(n.read || readIds.has(n.id)),
          persisted: Boolean(n.recipientId && targetIds.includes(n.recipientId)),
          createdAt: (n as any).createdAt ?? new Date(),
          ...(metadata ? { metadata } : {}),
        };
      });

    for (const n of notices.slice(0, 15)) {
      if (persistedNoticeIds.has(n.id)) continue;
      const itemId = `ntc_${n.id}`;
      const prefix = n.createdByRole === Role.TEACHER ? 'Teacher Notice' : 'Notice';
      const attachment = noticeAttachmentMeta(n);
      items.push({
        id: itemId,
        type: 'notice',
        title: n.title,
        subtitle: `${prefix} · ${n.batches?.length ? n.batches.join(', ') : 'All batches'}`,
        link: '/student',
        read: readIds.has(itemId),
        persisted: false,
        createdAt: (n as any).createdAt ? new Date((n as any).createdAt) : new Date(n.publishDate),
        metadata: {
          noticeId: n.id,
          hasAttachment: Boolean(attachment),
          attachment,
        },
      });
    }

    for (const c of classes) {
      if (c.batch && student.batch && c.batch !== student.batch) continue;
      const dayLabel = c.start.slice(0, 10) === today ? 'Today' : c.start.slice(5, 10);
      const itemId = `cls_${c.id}`;
      items.push({
        id: itemId,
        type: 'class',
        title: c.title,
        subtitle: `${dayLabel} · ${fmtTime(c.start)}`,
        link: `/student/modules/${c.moduleId}?tab=calendar`,
        read: readIds.has(itemId),
        persisted: false,
        createdAt: (c as any).createdAt ? new Date((c as any).createdAt) : new Date(),
      });
    }

    for (const tx of transactions) {
      const itemId = `pay_rec_${tx.id}`;
      items.push({
        id: itemId,
        type: 'payment',
        title: `Payment confirmed: LKR ${tx.amount.toLocaleString()}`,
        subtitle: tx.description || tx.category || 'Tuition fees',
        link: '/student/payments',
        read: readIds.has(itemId),
        persisted: false,
        createdAt: (tx as any).createdAt
          ? new Date((tx as any).createdAt)
          : tx.date
            ? new Date(`${tx.date}T00:00:00`)
            : new Date(),
      });
    }

    items.sort((a, b) => {
      if (a.read !== b.read) return a.read ? 1 : -1;
      const ta = a.createdAt ? new Date(a.createdAt).getTime() : 0;
      const tb = b.createdAt ? new Date(b.createdAt).getTime() : 0;
      return tb - ta;
    });

    const unreadCount = items.filter((i) => !i.read).length;
    return { items, unreadCount };
  }

  async getNotifications(user?: AuthenticatedUser): Promise<{
    items: NotificationItem[];
    unreadCount: number;
  }> {
    if (user?.role === Role.STUDENT) {
      return this.getStudentNotifications(user);
    }
    const now = new Date();
    const today = toISODate(now);

    const tenDaysAgo = new Date(now);
    tenDaysAgo.setDate(tenDaysAgo.getDate() - 10);
    const tenDaysAgoISO = toISODate(tenDaysAgo);

    // Automatically delete notifications older than 10 days
    if (typeof this.notificationModel.deleteMany === 'function') {
      await this.notificationModel
        .deleteMany({ createdAt: { $lt: tenDaysAgo } })
        .exec()
        .catch(() => {});
    }

    const [
      persisted,
      classes,
      students,
      modules,
      transactions,
      settings,
    ] = await Promise.all([
      this.notificationModel
        .find({
          $or: [
            { createdAt: { $gte: tenDaysAgo } },
            { createdAt: { $exists: false } },
          ],
        })
        .sort({ createdAt: -1 })
        .limit(50)
        .lean<Notification[]>()
        .exec(),
      this.onlineClassModel.find().lean<OnlineClass[]>().exec(),
      this.studentModel.find().lean<Student[]>().exec(),
      this.moduleModel.find().lean<CourseModule[]>().exec(),
      this.transactionModel.find().lean<Transaction[]>().exec(),
      this.settingsModel.findOne({ key: 'default' }).lean<Settings>().exec(),
    ]);

    const prefs = settings?.notifications ?? {
      payments: true,
      overdue: true,
      absence: false,
      classes: true,
      notices: true,
    };

    const readIds = new Set(
      persisted.filter((n) => n.read).map((n) => n.id),
    );

    const adminPersisted = persisted.filter((n) => {
      if (n.isReceipt) return false;
      const isStudentOnly =
        (Array.isArray(n.targetRoles) &&
          n.targetRoles.length === 1 &&
          n.targetRoles[0] === Role.STUDENT) ||
        (typeof n.recipientId === 'string' && n.recipientId.startsWith('STU-'));
      return !isStudentOnly;
    });

    const noticeIdsForAdmin = Array.from(
      new Set(
        adminPersisted
          .map((n) =>
            n.type === 'notice' && n.metadata?.noticeId
              ? String(n.metadata.noticeId)
              : null,
          )
          .filter((id): id is string => Boolean(id)),
      ),
    );
    const adminNoticeById = new Map<string, Pick<Notice, 'id' | 'attachment' | 'attachmentExpired'>>();
    if (this.noticeModel && noticeIdsForAdmin.length > 0) {
      const liveNoticeDocs = await this.noticeModel
        .find({ id: { $in: noticeIdsForAdmin } })
        .select('id attachment attachmentExpired')
        .lean<Pick<Notice, 'id' | 'attachment' | 'attachmentExpired'>[]>()
        .exec();
      for (const ln of liveNoticeDocs) {
        adminNoticeById.set(ln.id, ln);
      }
    }

    const items: NotificationItem[] = adminPersisted.map((n) => {
      let metadata = n.metadata;
      if (n.type === 'notice' && metadata?.noticeId && adminNoticeById.size > 0) {
        const liveNotice = adminNoticeById.get(String(metadata.noticeId));
        if (liveNotice) {
          const attachment = noticeAttachmentMeta(liveNotice);
          metadata = {
            ...metadata,
            hasAttachment: Boolean(attachment),
            attachment,
          };
        }
      }
      return {
        id: n.id,
        type: n.type,
        title: n.title,
        subtitle: n.subtitle,
        link: n.link || '/dashboard/notices',
        read: n.read,
        persisted: true,
        createdAt: (n as any).createdAt ?? new Date(),
        ...(metadata ? { metadata } : {}),
      };
    });

    // No notice alerts for admins: they create notices themselves.
    // Student-facing notice notifications come with the student portal.

    if (prefs.classes) {
      classes
        .filter(
          (c) =>
            c.status === ClassStatus.SCHEDULED &&
            c.start.slice(0, 10) >= today,
        )
        .sort((a, b) => a.start.localeCompare(b.start))
        .slice(0, 15)
        .forEach((c) => {
          const dayLabel =
            c.start.slice(0, 10) === today ? 'Today' : c.start.slice(5, 10);
          const itemId = `cls_${c.id}`;
          items.push({
            id: itemId,
            type: 'class',
            title: c.title,
            subtitle: `${dayLabel} · ${fmtTime(c.start)}`,
            link: '/dashboard/online-classes',
            read: readIds.has(itemId),
            persisted: false,
            createdAt: (c as any).createdAt ? new Date((c as any).createdAt) : new Date(),
          });
        });
    }

    if (prefs.overdue) {
      const feeMap = new Map(modules.map((m) => [m.id, m.fee]));
      const paidMap = new Map<string, number>();
      for (const tx of transactions) {
        if (
          tx.type === TxType.INCOME &&
          tx.category === 'Tuition fees' &&
          tx.studentId
        ) {
          paidMap.set(
            tx.studentId,
            (paidMap.get(tx.studentId) ?? 0) + tx.amount,
          );
        }
      }

      let owingCount = 0;
      for (const s of students) {
        if (s.status !== 'active') continue;
        const feeTotal = s.moduleIds.reduce(
          (sum, id) => sum + (feeMap.get(id) ?? 0),
          0,
        );
        const outstanding = Math.max(0, feeTotal - (paidMap.get(s.id) ?? 0));
        if (outstanding > 100000) owingCount += 1;
      }

      if (owingCount > 0) {
        const itemId = 'pay_overdue';
        items.push({
          id: itemId,
          type: 'payment',
          title: `${owingCount} students have large outstanding balances`,
          subtitle: 'Finance reminder',
          link: '/dashboard/finance',
          read: readIds.has(itemId),
          persisted: false,
          createdAt: new Date(),
        });
      }
    }

    const persistedStudentRegIds = new Set(
      persisted
        .filter((n) => n.id.startsWith('notif_stu_reg_') || n.id.startsWith('stu_reg_'))
        .map((n) => n.id.replace(/^(notif_stu_reg_|stu_reg_)/, '')),
    );

    students
      .filter(
        (s) =>
          !persistedStudentRegIds.has(s.id) &&
          (s.status === 'pending' ||
            (s.enrollmentDate &&
              s.enrollmentDate >= tenDaysAgoISO &&
              s.enrollmentDate <= today)),
      )
      .slice(0, 15)
      .forEach((s) => {
        const itemId = `stu_reg_${s.id}`;
        const isPending = s.status === 'pending';
        items.push({
          id: itemId,
          type: 'student',
          title: isPending
            ? `Student Verification Required: ${s.fullName}`
            : `New Student Registration: ${s.fullName}`,
          subtitle: isPending
            ? `Self-registered student awaiting admin verification · ${s.batch || 'Batch'}`
            : `${s.enrollmentDate === today ? 'Enrolled today' : `Enrolled ${s.enrollmentDate}`} · ${s.batch || 'Batch'}`,
          link: isPending ? '/dashboard/students?status=pending' : '/dashboard/students',
          read: readIds.has(itemId),
          persisted: false,
          createdAt: (s as any).createdAt
            ? new Date((s as any).createdAt)
            : s.enrollmentDate
              ? new Date(`${s.enrollmentDate}T00:00:00`)
              : new Date(),
        });
      });

    if (prefs.payments) {
      const studentNameMap = new Map(students.map((s) => [s.id, s.fullName]));
      transactions
        .filter(
          (tx) =>
            tx.type === TxType.INCOME &&
            tx.date >= tenDaysAgoISO &&
            tx.date <= today,
        )
        .slice(0, 15)
        .forEach((tx) => {
          const itemId = `pay_rec_${tx.id}`;
          const sName = tx.studentId ? studentNameMap.get(tx.studentId) : null;
          items.push({
            id: itemId,
            type: 'payment',
            title: `Payment received: LKR ${tx.amount.toLocaleString()}`,
            subtitle: sName
              ? `${sName} · ${tx.category || 'Tuition fees'}`
              : tx.description || tx.category || 'Tuition payment',
            link: '/dashboard/finance',
            read: readIds.has(itemId),
            persisted: false,
            createdAt: (tx as any).createdAt
              ? new Date((tx as any).createdAt)
              : tx.date
                ? new Date(`${tx.date}T00:00:00`)
                : new Date(),
          });
        });
    }

    // Sort unread notifications first at top, read notifications below unread ones
    items.sort((a, b) => {
      if (a.read === b.read) return 0;
      return a.read ? 1 : -1;
    });

    const unreadCount = items.filter((i) => !i.read).length;
    return { items, unreadCount };
  }

  async getUnreadCount(user?: AuthenticatedUser): Promise<{ unreadCount: number }> {
    const result = await this.getNotifications(user);
    return { unreadCount: result.unreadCount };
  }

  async create(dto: CreateNotificationDto): Promise<NotificationItem> {
    const id = await this.generateNextNotificationId();
    const created = await this.notificationModel.create({
      id,
      type: dto.type ?? 'system',
      title: dto.title.trim(),
      subtitle: (dto.subtitle ?? '').trim(),
      link: dto.link ?? '/dashboard/notices',
      read: false,
      recipientId: null,
      actorId: dto.actorId,
      actorRole: dto.actorRole,
      targetRoles: dto.targetRoles,
      targetUserIds: dto.targetUserIds,
      targetBatch: dto.targetBatch,
      priority: dto.priority,
      metadata: dto.metadata,
    });

    return {
      id: created.id,
      type: created.type,
      title: created.title,
      subtitle: created.subtitle,
      link: created.link,
      read: created.read,
      persisted: true,
      ...(created.metadata ? { metadata: created.metadata } : {}),
    };
  }

  async markAsRead(
    id: string,
    user?: AuthenticatedUser,
  ): Promise<{ id: string; read: true }> {
    if (user?.role === Role.STUDENT) {
      const { student } = await this.resolveStudentContext(user);
      const ownerId = student?.id ?? user.sub;
      const existing = await this.notificationModel
        .findOne({ id })
        .lean<Notification>()
        .exec();

      if (
        existing &&
        !existing.isReceipt &&
        (existing.recipientId === ownerId ||
          existing.recipientId === user.sub ||
          existing.targetUserIds?.includes(ownerId) ||
          existing.targetUserIds?.includes(user.sub))
      ) {
        if (!existing.read) {
          await this.notificationModel
            .updateOne({ id }, { $set: { read: true } })
            .exec();
        }
        return { id, read: true };
      }

      const receiptId = `receipt_${ownerId}_${id}`;
      await this.notificationModel
        .updateOne(
          { id: receiptId },
          {
            $setOnInsert: {
              id: receiptId,
              type: id.startsWith('cls_')
                ? 'class'
                : id.startsWith('pay_')
                  ? 'payment'
                  : id.startsWith('ntc_')
                    ? 'notice'
                    : 'student',
              title: id,
              subtitle: '',
              link: '/student',
              isReceipt: true,
              recipientId: ownerId,
              metadata: { sourceId: id },
            },
            $set: { read: true },
          },
          { upsert: true },
        )
        .exec();
      return { id, read: true };
    }

    const existing = await this.notificationModel
      .findOne({ id })
      .lean<Notification>()
      .exec();

    if (existing?.read) {
      return { id: existing.id, read: true };
    }

    if (existing) {
      await this.notificationModel
        .updateOne({ id }, { $set: { read: true } })
        .exec();
      return { id: existing.id, read: true };
    }

    const type: NotificationType = id.startsWith('cls_')
      ? 'class'
      : id.startsWith('pay_')
        ? 'payment'
        : id.startsWith('stu_')
          ? 'student'
          : id.startsWith('ntc_')
            ? 'notice'
            : 'system';

    await this.notificationModel.create({
      id,
      type,
      title: id,
      subtitle: '',
      link: '/dashboard/notices',
      read: true,
      isReceipt: true,
      recipientId: null,
    });

    return { id, read: true };
  }

  async markAllAsRead(
    user?: AuthenticatedUser,
  ): Promise<{ updatedCount: number }> {
    if (user?.role === Role.STUDENT) {
      const { items } = await this.getStudentNotifications(user);
      const unreadItems = items.filter((i) => !i.read);
      if (unreadItems.length === 0) {
        return { updatedCount: 0 };
      }

      await Promise.all(
        unreadItems.map((item) => this.markAsRead(item.id, user)),
      );
      return { updatedCount: unreadItems.length };
    }

    const { items } = await this.getNotifications();
    const unreadItems = items.filter((i) => !i.read);
    if (unreadItems.length === 0) {
      return { updatedCount: 0 };
    }

    const persistedUnreadIds = unreadItems
      .filter((i) => i.persisted)
      .map((i) => i.id);
    let modifiedCount = 0;
    if (persistedUnreadIds.length > 0) {
      const res = await this.notificationModel
        .updateMany({ id: { $in: persistedUnreadIds } }, { $set: { read: true } })
        .exec();
      modifiedCount = res.modifiedCount ?? 0;
    }

    const dynamicUnread = unreadItems.filter((i) => !i.persisted);
    if (dynamicUnread.length > 0) {
      await Promise.all(
        dynamicUnread.map((item) =>
          this.notificationModel
            .updateOne(
              { id: item.id },
              {
                $setOnInsert: {
                  id: item.id,
                  type: item.type,
                  title: item.title,
                  subtitle: item.subtitle,
                  link: item.link,
                  isReceipt: true,
                  recipientId: null,
                },
                $set: { read: true },
              },
              { upsert: true },
            )
            .exec(),
        ),
      );
    }

    return { updatedCount: modifiedCount + dynamicUnread.length };
  }

  async markAsUnread(
    id: string,
    user?: AuthenticatedUser,
  ): Promise<{ id: string; read: false }> {
    if (user?.role === Role.STUDENT) {
      const { student } = await this.resolveStudentContext(user);
      const ownerId = student?.id ?? user.sub;
      await this.notificationModel.deleteOne({
        id: `receipt_${ownerId}_${id}`,
        isReceipt: true,
      }).exec();
      const existing = await this.notificationModel.findOne({ id }).lean<Notification>().exec();
      if (existing && (existing.recipientId === ownerId || existing.recipientId === user.sub)) {
        await this.notificationModel.updateOne({ id }, { $set: { read: false } }).exec();
      }
      return { id, read: false };
    }

    const existing = await this.notificationModel.findOne({ id }).lean<Notification>().exec();
    if (!existing) throw new NotFoundException(`Notification "${id}" not found`);
    await this.notificationModel.updateOne({ id }, { $set: { read: false } }).exec();
    return { id, read: false };
  }

  async clearRead(user?: AuthenticatedUser): Promise<{ deletedCount: number }> {
    if (user?.role === Role.STUDENT) {
      const { student } = await this.resolveStudentContext(user);
      const ownerIds = [student?.id, user.sub].filter(Boolean);
      const result = await this.notificationModel.deleteMany({
        read: true,
        $or: [
          { recipientId: { $in: ownerIds } },
          { isReceipt: true, recipientId: { $in: ownerIds } },
        ],
      }).exec();
      return { deletedCount: result.deletedCount ?? 0 };
    }

    const result = await this.notificationModel.deleteMany({ read: true }).exec();
    return { deletedCount: result.deletedCount ?? 0 };
  }

  async remove(id: string): Promise<{ deleted: true; id: string }> {
    const res = await this.notificationModel.deleteOne({ id }).exec();
    if (!res.deletedCount) {
      throw new NotFoundException(`Notification "${id}" not found`);
    }
    return { deleted: true, id };
  }

  private async generateNextNotificationId(): Promise<string> {
    if (this.counterModel) {
      const counter = await this.counterModel
        .findOneAndUpdate(
          { _id: 'notification' },
          { $inc: { seq: 1 } },
          { upsert: true, returnDocument: 'after' },
        )
        .lean()
        .exec();
      const seq = counter?.seq ?? 1;
      return `NTF-${String(seq).padStart(3, '0')}`;
    }

    return 'NTF-001';
  }
}
