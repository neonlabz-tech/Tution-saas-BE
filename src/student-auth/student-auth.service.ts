import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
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
import {
  AttendanceRecord,
  type AttendanceRecordDocument,
} from '../attendance/schemas/attendance.schema.js';
import { Batch, type BatchDocument } from '../batches/schemas/batch.schema.js';
import { Role } from '../enums/role.enum.js';
import {
  AttendanceStatus,
  ModuleStatus,
  NoticeStatus,
  TxType,
} from '../enums/status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../finance/schemas/transaction.schema.js';
import {
  CourseModule,
  type CourseModuleDocument,
} from '../modules/schemas/module.schema.js';
import { Notice, type NoticeDocument } from '../notices/schemas/notice.schema.js';
import { NotificationsService } from '../notifications/notifications.service.js';
import {
  Notification,
  type NotificationDocument,
} from '../notifications/schemas/notification.schema.js';
import {
  OnlineClass,
  type OnlineClassDocument,
} from '../online-classes/schemas/online-class.schema.js';
import { Payment, type PaymentDocument } from '../payments/schemas/payment.schema.js';
import {
  Settings,
  type SettingsDocument,
} from '../settings/schemas/settings.schema.js';
import {
  Student,
  type StudentDocument,
} from '../students/schemas/student.schema.js';
import { StudentsService } from '../students/students.service.js';
import { Teacher, type TeacherDocument } from '../teachers/schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import { LoginRateLimiterService } from '../auth/login-rate-limiter.service.js';
import type { StudentForgotPasswordDto } from './dto/student-forgot-password.dto.js';
import type { StudentLoginDto } from './dto/student-login.dto.js';
import type { StudentRegisterDto } from './dto/student-register.dto.js';
import type { StudentResetPasswordDto } from './dto/student-reset-password.dto.js';

export const STUDENT_COOKIE_NAME = 'eduflow_student_token';
export const STUDENT_COOKIE_MAX_AGE = 24 * 60 * 60 * 1000; // 1 day

@Injectable()
export class StudentAuthService {
  private readonly logger = new Logger(StudentAuthService.name);

  constructor(
    @InjectModel(User.name) private readonly userModel: Model<UserDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    private readonly studentsService: StudentsService,
    @Inject(JwtService) private readonly jwtService: JwtService,
    @Inject(ConfigService) private readonly configService: ConfigService,
    @Optional()
    @Inject(LoginRateLimiterService)
    private readonly rateLimiter: LoginRateLimiterService = new LoginRateLimiterService(),
    @Optional()
    @InjectModel(CourseModule.name)
    private readonly moduleModel?: Model<CourseModuleDocument>,
    @Optional()
    @InjectModel(Teacher.name)
    private readonly teacherModel?: Model<TeacherDocument>,
    @Optional()
    @InjectModel(OnlineClass.name)
    private readonly onlineClassModel?: Model<OnlineClassDocument>,
    @Optional()
    @InjectModel(Notice.name)
    private readonly noticeModel?: Model<NoticeDocument>,
    @Optional()
    @InjectModel(Payment.name)
    private readonly paymentModel?: Model<PaymentDocument>,
    @Optional()
    @InjectModel(Transaction.name)
    private readonly transactionModel?: Model<TransactionDocument>,
    @Optional()
    @InjectModel(AttendanceRecord.name)
    private readonly attendanceModel?: Model<AttendanceRecordDocument>,
    @Optional()
    @InjectModel(Batch.name)
    private readonly batchModel?: Model<BatchDocument>,
    @Optional()
    @InjectModel(Settings.name)
    private readonly settingsModel?: Model<SettingsDocument>,
    @Optional()
    private readonly notificationsService?: NotificationsService,
  ) {}

  async getRegistrationOptions() {
    const [batches, modules] = await Promise.all([
      this.batchModel
        ? this.batchModel
            .find({ status: { $ne: 'archived' } })
            .select('id name code year status')
            .sort({ year: -1, name: 1 })
            .lean()
            .exec()
        : Promise.resolve([]),
      this.moduleModel
        ? this.moduleModel
            .find({ status: { $ne: ModuleStatus.ARCHIVED } })
            .select('id code name description fee duration batches status')
            .sort({ createdAt: -1 })
            .lean()
            .exec()
        : Promise.resolve([]),
    ]);

    return { batches, modules };
  }

  async checkAccount(
    email: string,
  ): Promise<{ exists: boolean; mustChangePassword: boolean }> {
    const cleanEmail = (email || '').trim().toLowerCase();
    if (!cleanEmail) {
      return { exists: false, mustChangePassword: false };
    }
    const user = await this.userModel
      .findOne({ email: cleanEmail, role: Role.STUDENT })
      .lean<User>()
      .exec();
    if (!user) {
      return { exists: false, mustChangePassword: false };
    }
    return {
      exists: true,
      mustChangePassword: Boolean(user.mustChangePassword),
    };
  }

  async register(
    dto: StudentRegisterDto,
  ): Promise<{ message: string; studentId: string }> {
    const email = dto.email.trim().toLowerCase();

    // Check for existing user with same email
    const existingUser = await this.userModel.findOne({ email }).lean<User>().exec();
    if (existingUser) {
      throw new ConflictException(
        `An account with email "${email}" already exists`,
      );
    }

    // Create the student with pending status and student user account
    const created = await this.studentsService.create({
      fullName: dto.fullName.trim(),
      email,
      phone: dto.phone.trim(),
      dob: dto.dob,
      address: dto.address.trim(),
      guardianName: dto.guardianName.trim(),
      guardianPhone: dto.guardianPhone.trim(),
      batch: dto.batch.trim(),
      moduleIds: dto.moduleIds,
      enrollmentDate: new Date().toISOString().slice(0, 10),
      status: 'pending',
      password: dto.password,
      isSelfRegistered: true,
    });

    // Create admin notification for verification
    await this.notificationModel
      .create({
        id: `notif_stu_reg_${created.id}`,
        type: 'student',
        title: `Student Verification Required: ${dto.fullName.trim()}`,
        subtitle: `${dto.fullName.trim()} (${email}) has registered and is awaiting verification`,
        link: `/dashboard/students?status=pending`,
        read: false,
        recipientId: null,
        targetRoles: [Role.ADMIN, Role.SUPER_ADMIN],
      })
      .catch((err) => {
        this.logger.warn(
          `Failed to create student registration notification: ${err}`,
        );
      });

    return {
      message:
        'Registration received. Your account is pending administrator verification. You will receive an email once approved.',
      studentId: created.id,
    };
  }

  async login(dto: StudentLoginDto): Promise<{
    accessToken: string;
    user: {
      id: string;
      fullName: string;
      email: string;
      role: Role;
      studentId: string | null;
      status: string;
      mustChangePassword?: boolean;
    };
  }> {
    const email = dto.email.trim().toLowerCase();
    const cleanPassword = dto.password?.trim() || '';

    const lockout = this.rateLimiter.checkLockout(email);
    if (lockout.isLocked) {
      this.rateLimiter.throwTooManyRequests(lockout.retryAfter);
    }

    const user = await this.userModel
      .findOne({ email, role: Role.STUDENT })
      .select('+passwordHash')
      .exec();

    if (!user) {
      this.rateLimiter.recordFailure(email);
      throw new UnauthorizedException('Invalid email or password');
    }

    if (!user.isActive) {
      throw new ForbiddenException(
        'Your account is pending administrator verification. Please wait until your registration is approved.',
      );
    }

    const valid =
      (await bcrypt.compare(cleanPassword, user.passwordHash)) ||
      (await bcrypt.compare(dto.password, user.passwordHash));

    if (!valid) {
      this.rateLimiter.recordFailure(email);
      throw new UnauthorizedException('Invalid email or password');
    }

    this.rateLimiter.recordSuccess(email);

    const cfg = getAuthConfig(this.configService);
    let mustChangePassword = Boolean(user.mustChangePassword);

    if (dto.newPassword) {
      user.passwordHash = await bcrypt.hash(dto.newPassword, cfg.bcryptSaltRounds);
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

    const accessToken = await this.jwtService.signAsync(payload, {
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
        studentId: user.studentId ?? null,
        status: user.isActive ? 'active' : 'pending',
        mustChangePassword,
      },
    };
  }

  async me(userId: string) {
    const user = await this.userModel
      .findOne({ id: userId, role: Role.STUDENT, isActive: true })
      .lean<User>()
      .exec();

    if (!user) {
      throw new UnauthorizedException('Student account has been removed or deactivated');
    }

    let studentProfile = null;
    if (user.studentId) {
      studentProfile = await this.studentModel
        .findOne({ id: user.studentId })
        .lean()
        .exec();

      if (!studentProfile) {
        throw new UnauthorizedException('Student record no longer exists');
      }
    }

    return {
      id: user.id,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      isActive: user.isActive,
      studentId: user.studentId ?? null,
      mustChangePassword: Boolean(user.mustChangePassword),
      student: studentProfile,
    };
  }

  async getPortalData(authUser: AuthenticatedUser) {
    const user = await this.userModel
      .findOne({ id: authUser.sub, role: Role.STUDENT, isActive: true })
      .lean<User>()
      .exec();

    if (!user) {
      throw new UnauthorizedException('Student account has been removed or deactivated');
    }

    const settingsDoc = this.settingsModel
      ? await this.settingsModel
          .findOne({ key: 'default' })
          .select('institute')
          .lean<{ institute?: { name?: string } }>()
          .exec()
      : null;
    const instituteName = settingsDoc?.institute?.name?.trim() || 'Tuition Institute';

    const student = user.studentId
      ? await this.studentModel.findOne({ id: user.studentId }).lean<Student>().exec()
      : null;

    if (!student) {
      return {
        linked: false,
        instituteName,
        profile: null,
        modules: [],
        classes: [],
        notices: [],
        payments: [],
        paymentSummary: { totalFees: 0, paid: 0, outstanding: 0 },
        attendanceSummary: { rate: 0, present: 0, late: 0, absent: 0, excused: 0, total: 0 },
        attendanceRecords: [],
        notifications: [],
      };
    }

    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const today = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const enrolledIds = student.moduleIds ?? [];

    const [
      moduleDocs,
      classDocs,
      noticeDocs,
      paymentDocs,
      transactionDocs,
      attendanceDocs,
      notifResult,
    ] = await Promise.all([
      enrolledIds.length > 0 && this.moduleModel
        ? this.moduleModel
            .find({ id: { $in: enrolledIds } })
            .select('id code name description fee duration teacherId batches status')
            .lean<CourseModule[]>()
            .exec()
        : Promise.resolve([]),
      enrolledIds.length > 0 && this.onlineClassModel
        ? this.onlineClassModel
            .find({ moduleId: { $in: enrolledIds } })
            .sort({ start: 1 })
            .lean<OnlineClass[]>()
            .exec()
        : Promise.resolve([]),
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
            .lean<Notice[]>()
            .exec()
        : Promise.resolve([]),
      this.paymentModel
        ? this.paymentModel
            .find({ studentId: student.id })
            .sort({ date: -1, createdAt: -1 })
            .lean<Payment[]>()
            .exec()
        : Promise.resolve([]),
      this.transactionModel
        ? this.transactionModel
            .find({ studentId: student.id, type: TxType.INCOME })
            .sort({ date: -1, createdAt: -1 })
            .lean<Transaction[]>()
            .exec()
        : Promise.resolve([]),
      this.attendanceModel
        ? this.attendanceModel
            .find({ studentId: student.id })
            .sort({ date: -1, createdAt: -1 })
            .lean<AttendanceRecord[]>()
            .exec()
        : Promise.resolve([]),
      this.notificationsService
        ? this.notificationsService.getNotifications(authUser)
        : Promise.resolve({ items: [], unreadCount: 0 }),
    ]);

    const teacherIds = Array.from(
      new Set(moduleDocs.map((m) => m.teacherId).filter((t): t is string => Boolean(t))),
    );
    const teacherDocs =
      teacherIds.length > 0 && this.teacherModel
        ? await this.teacherModel
            .find({ id: { $in: teacherIds } })
            .select('id fullName email phone qualification specialization')
            .lean<Teacher[]>()
            .exec()
        : [];
    const teacherMap = new Map(teacherDocs.map((t) => [t.id, t]));

    const moduleMap = new Map<string, CourseModule>();
    for (const m of moduleDocs) {
      moduleMap.set(m.id, m);
    }

    const modules = enrolledIds
      .map((id) => moduleMap.get(id))
      .filter((m): m is CourseModule => Boolean(m))
      .map((m) => ({
        id: m.id,
        code: m.code,
        name: m.name,
        description: m.description,
        fee: m.fee,
        duration: m.duration,
        teacherId: m.teacherId ?? null,
        batches: m.batches ?? [],
        status: m.status,
        teacher: m.teacherId ? (teacherMap.get(m.teacherId) ?? null) : null,
      }));

    // Keep classes matching enrolled modules and (if batch is set) student's batch
    const classes = classDocs.filter(
      (c) => !c.batch || !student.batch || c.batch === student.batch,
    );

    const totalFees = modules.reduce((sum, m) => sum + (Number(m.fee) || 0), 0);
    const paidTotal = transactionDocs
      .filter((tx) => tx.type === TxType.INCOME && tx.category === 'Tuition fees')
      .reduce((sum, tx) => sum + (Number(tx.amount) || 0), 0);
    const outstanding = Math.max(0, totalFees - paidTotal);

    const linkedTxIds = new Set(
      paymentDocs.map((p) => p.transactionId).filter((id): id is string => Boolean(id)),
    );
    const mappedPayments = paymentDocs
      .filter((p) => p.status !== 'void' && p.status !== 'refunded')
      .map((p) => ({
        id: p.id,
        receiptNo: p.receiptNo || p.id,
        date: p.date,
        description: p.description || `${p.category} - ${student.fullName}`,
        category: p.category || 'Tuition fees',
        amount: Number(p.amount) || 0,
        method: p.method || 'Cash',
        status: p.status === 'completed' ? 'paid' : 'pending',
      }));
    for (const tx of transactionDocs) {
      if (linkedTxIds.has(tx.id)) continue;
      mappedPayments.push({
        id: tx.id,
        receiptNo: tx.id,
        date: tx.date,
        description: tx.description || `${tx.category || 'Tuition fees'}`,
        category: tx.category || 'Tuition fees',
        amount: Number(tx.amount) || 0,
        method: tx.method || 'Cash',
        status: 'paid',
      });
    }
    mappedPayments.sort((a, b) => b.date.localeCompare(a.date));

    let present = 0;
    let late = 0;
    let absent = 0;
    let excused = 0;
    for (const rec of attendanceDocs) {
      if (rec.status === AttendanceStatus.PRESENT) present += 1;
      else if (rec.status === AttendanceStatus.LATE) late += 1;
      else if (rec.status === AttendanceStatus.ABSENT) absent += 1;
      else if (rec.status === AttendanceStatus.EXCUSED) excused += 1;
    }
    const counted = present + late + absent;
    const rate = counted === 0 ? 0 : Math.round(((present + late) / counted) * 1000) / 10;

    const attendanceRecords = attendanceDocs.slice(0, 50).map((r) => ({
      id: r.id,
      studentId: r.studentId,
      moduleId: r.moduleId,
      moduleName: moduleMap.get(r.moduleId)?.name ?? r.moduleId,
      date: r.date,
      status: r.status,
      method: r.method ?? 'manual',
    }));

    return {
      linked: true,
      instituteName,
      profile: {
        id: student.id,
        ref: student.ref,
        fullName: student.fullName,
        email: student.email,
        phone: student.phone,
        dob: student.dob,
        address: student.address,
        guardianName: student.guardianName,
        guardianPhone: student.guardianPhone,
        batch: student.batch,
        moduleIds: student.moduleIds ?? [],
        enrollmentDate: student.enrollmentDate,
        status: student.status,
        qrPayload: `EDUFLOW:${student.ref}`,
      },
      modules,
      classes,
      notices: noticeDocs,
      payments: mappedPayments,
      paymentSummary: {
        totalFees,
        paid: paidTotal,
        outstanding,
      },
      attendanceSummary: {
        rate,
        present,
        late,
        absent,
        excused,
        total: attendanceDocs.length,
      },
      attendanceRecords,
      notifications: notifResult.items,
    };
  }

  async getStudentNotifications(user: AuthenticatedUser) {
    if (!this.notificationsService) {
      return { items: [], unreadCount: 0 };
    }
    return this.notificationsService.getNotifications(user);
  }

  async markStudentNotificationRead(id: string, user: AuthenticatedUser) {
    if (!this.notificationsService) {
      return { id, read: true };
    }
    return this.notificationsService.markAsRead(id, user);
  }

  async markAllStudentNotificationsRead(user: AuthenticatedUser) {
    if (!this.notificationsService) {
      return { updatedCount: 0 };
    }
    return this.notificationsService.markAllAsRead(user);
  }

  async changePassword(
    userId: string,
    dto: { newPassword: string; currentPassword?: string },
  ): Promise<{ message: string }> {
    const user = await this.userModel
      .findOne({ id: userId, role: Role.STUDENT })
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
    } else if (!user.mustChangePassword) {
      throw new BadRequestException('Current password is required');
    }

    const cfg = getAuthConfig(this.configService);
    user.passwordHash = await bcrypt.hash(dto.newPassword, cfg.bcryptSaltRounds);
    user.mustChangePassword = false;
    await user.save();

    return { message: 'Password updated successfully' };
  }

  async forgotPassword(
    dto: StudentForgotPasswordDto,
  ): Promise<{ message: string; devResetUrl?: string }> {
    const email = dto.email.trim().toLowerCase();
    const cfg = getAuthConfig(this.configService);

    const safeMessage =
      'If a student account with that email exists, a password reset link has been sent.';

    const user = await this.userModel
      .findOne({ email, role: Role.STUDENT, isActive: true })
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

    const resetUrl = `${cfg.frontendUrl}/student/reset-password?token=${token}`;

    if (!cfg.resendApiKey) {
      this.logger.warn(
        `[Resend API Key not set] Student password reset link for ${email}: ${resetUrl}`,
      );
    } else {
      try {
        const response = await fetch('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${cfg.resendApiKey}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            from: cfg.emailFrom,
            to: [email],
            subject: 'Reset your password - EduFlow Student Portal',
            html: `
              <div style="font-family: Arial, sans-serif; max-width: 560px; margin: 0 auto; padding: 24px; border: 1px solid #e2e8f0; border-radius: 12px; background-color: #ffffff;">
                <h2 style="color: #0f172a; margin-bottom: 16px;">Password Reset Request</h2>
                <p style="color: #334155; font-size: 15px; line-height: 1.5;">Hello ${user.fullName},</p>
                <p style="color: #334155; font-size: 15px; line-height: 1.5;">
                  We received a request to reset the password for your student portal account on <strong>${cfg.instituteName}</strong>.
                </p>
                <div style="margin: 28px 0; text-align: center;">
                  <a href="${resetUrl}" style="background-color: #6366f1; color: #ffffff; padding: 12px 28px; border-radius: 8px; text-decoration: none; font-weight: bold; display: inline-block;">
                    Reset Password
                  </a>
                </div>
                <p style="color: #64748b; font-size: 13px; line-height: 1.4;">
                  This link is valid for 1 hour. If you didn't request a password reset, you can safely ignore this email.
                </p>
                <hr style="border: none; border-top: 1px solid #e2e8f0; margin: 24px 0;" />
                <p style="color: #94a3b8; font-size: 12px;">
                  Button not working? Copy and paste this URL into your browser:<br />
                  <a href="${resetUrl}" style="color: #6366f1; word-break: break-all;">${resetUrl}</a>
                </p>
              </div>
            `,
          }),
        });

        if (!response.ok) {
          const errorText = await response.text();
          this.logger.error(
            `Resend API call failed (${response.status}): ${errorText}`,
          );
        } else {
          this.logger.log(`Student password reset email sent to ${email} via Resend`);
        }
      } catch (err) {
        this.logger.error(
          `Error sending student password reset email to ${email}: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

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
        role: Role.STUDENT,
      })
      .lean()
      .exec();
    return Boolean(user);
  }

  async resetPassword(dto: StudentResetPasswordDto): Promise<{ message: string }> {
    const now = new Date();

    const user = await this.userModel
      .findOne({
        resetPasswordToken: dto.token,
        resetPasswordExpires: { $gt: now },
        role: Role.STUDENT,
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
