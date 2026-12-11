import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Role } from '../enums/role.enum.js';
import { AttendanceStatus, TxType } from '../enums/status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../finance/schemas/transaction.schema.js';
import {
  CourseModule,
  type CourseModuleDocument,
} from '../modules/schemas/module.schema.js';
import {
  Student,
  type StudentDocument,
} from '../students/schemas/student.schema.js';
import { BulkMarkUnmarkedDto } from './dto/bulk-mark-unmarked.dto.js';
import { DailyRosterQueryDto } from './dto/daily-roster.dto.js';
import { MarkManualAttendanceDto } from './dto/mark-manual-attendance.dto.js';
import { MarkQrAttendanceDto } from './dto/mark-qr-attendance.dto.js';
import { QueryAttendanceSummariesDto } from './dto/query-attendance-summaries.dto.js';
import { QueryAttendanceDto } from './dto/query-attendance.dto.js';
import { StudentHistoryQueryDto } from './dto/student-history-query.dto.js';
import { UpsertAttendanceDto } from './dto/upsert-attendance.dto.js';
import { VerifyQrDto } from './dto/verify-qr.dto.js';
import {
  AttendanceRecord,
  type AttendanceRecordDocument,
} from './schemas/attendance.schema.js';

export interface VerifyQrResponse {
  valid: boolean;
  message: string;
  student: {
    id: string;
    ref: string;
    fullName: string;
    email: string;
    phone: string;
    batch: string;
    status: string;
    moduleIds: string[];
    feeTotal: number;
    paidTotal: number;
    outstanding: number;
    paymentStatus: 'paid' | 'partial' | 'unpaid';
    paymentMonth: string;
    currentMonthFee: number;
    currentMonthPaid: number;
    currentMonthPending: number;
    lastMonth: string;
    previousMonthFee: number;
    lastMonthPaid: number;
    lastMonthPending: number;
    enrolledLastMonth: boolean;
    totalMonthlyOutstanding: number;
  };
  enrolledInModule?: boolean;
  alreadyMarked?: boolean;
  existingAttendance?: AttendanceRecord;
}

export interface MarkAttendanceResponse {
  success: boolean;
  message: string;
  isNew: boolean;
  record: AttendanceRecord;
  student: {
    id: string;
    fullName: string;
    batch: string;
  };
  module: {
    id: string;
    name: string;
    code: string;
  };
}

export interface AttendanceStatsResponse {
  date: string;
  moduleId: string;
  counts: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
  };
  rate: number;
  records: AttendanceRecord[];
}

export interface DailyRosterEntry {
  key: string;
  student: {
    id: string;
    fullName: string;
    email: string;
    phone: string;
    batch: string;
    status: string;
    avatar?: string;
  };
  module: {
    id: string;
    name: string;
    code: string;
  };
  record: AttendanceRecord | null;
}

export interface DailyRosterResponse {
  date: string;
  moduleId: string;
  batch: string;
  totalEntries: number;
  markedCount: number;
  unmarkedCount: number;
  counts: {
    present: number;
    absent: number;
    late: number;
    excused: number;
  };
  rows: DailyRosterEntry[];
}

export interface StudentAttendanceSummary {
  student: {
    id: string;
    fullName: string;
    email: string;
    batch: string;
    status: string;
    phone?: string;
  };
  present: number;
  absent: number;
  late: number;
  excused: number;
  total: number;
  rate: number;
}

export interface AttendanceSummariesResponse {
  from: string;
  to: string;
  moduleId: string;
  batch: string;
  totalStudents: number;
  overallCounts: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
  };
  overallRate: number;
  summaries: StudentAttendanceSummary[];
}

export interface StudentHistoryRecord extends AttendanceRecord {
  module?: {
    id: string;
    name: string;
    code: string;
  };
}

export interface StudentHistoryResponse {
  student: {
    id: string;
    fullName: string;
    email: string;
    phone: string;
    batch: string;
    status: string;
    moduleIds: string[];
  };
  overallRate: number;
  counts: {
    present: number;
    absent: number;
    late: number;
    excused: number;
    total: number;
  };
  records: StudentHistoryRecord[];
}

export interface BulkMarkUnmarkedResponse {
  success: boolean;
  message: string;
  date: string;
  moduleId: string;
  batch: string;
  markedCount: number;
  records: AttendanceRecord[];
}

const KNOWN_MODULE_NAMES: Record<string, string> = {
  mod_acc: 'Accounting',
  acc: 'Accounting',
  mod_ict: 'ICT & Programming',
  ict: 'ICT & Programming',
  mod_mth: 'Combined Mathematics',
  mth: 'Combined Mathematics',
  mod_phy: 'Physics',
  phy: 'Physics',
  mod_che: 'Chemistry',
  che: 'Chemistry',
  mod_bio: 'Biology',
  bio: 'Biology',
  mod_eng: 'General English',
  eng: 'General English',
  mod_bus: 'Business Studies',
  bus: 'Business Studies',
  mod_eco: 'Economics',
  eco: 'Economics',
};

@Injectable()
export class AttendanceService {
  private readonly logger = new Logger(AttendanceService.name);

  constructor(
    @InjectModel(AttendanceRecord.name)
    private readonly attendanceModel: Model<AttendanceRecordDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(CourseModule.name)
    private readonly moduleModel: Model<CourseModuleDocument>,

    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
  ) {}

  private escapeRegex(str: string): string {
    return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }

  private formatModuleName(nameOrId: string, code?: string): string {
    if (!nameOrId) return 'General Module';
    const clean = nameOrId.trim();
    const lower = clean.toLowerCase();
    if (KNOWN_MODULE_NAMES[lower]) {
      return KNOWN_MODULE_NAMES[lower];
    }
    const stripped = clean.replace(/^(mod_|module_)/i, '');
    const strippedLower = stripped.toLowerCase();
    if (KNOWN_MODULE_NAMES[strippedLower]) {
      return KNOWN_MODULE_NAMES[strippedLower];
    }
    if (code) {
      const codeLower = code.trim().toLowerCase();
      if (KNOWN_MODULE_NAMES[codeLower]) {
        return KNOWN_MODULE_NAMES[codeLower];
      }
    }
    if (/^[0-9a-f]{6,}$/i.test(stripped)) {
      return 'General Module';
    }
    if (clean.startsWith('Mod_') || clean.startsWith('mod_')) {
      return stripped ? stripped.charAt(0).toUpperCase() + stripped.slice(1) : 'General Module';
    }
    return clean;
  }

  private normalizeCode(code: string): string {
    return code
      .trim()
      .replace(/^eduflow:/i, '')
      .trim();
  }

  private getDefaultMonthRange(): { from: string; to: string } {
    const now = new Date();
    const y = now.getFullYear();
    const m = String(now.getMonth() + 1).padStart(2, '0');
    const lastDay = new Date(y, now.getMonth() + 1, 0).getDate();
    return {
      from: `${y}-${m}-01`,
      to: `${y}-${m}-${String(lastDay).padStart(2, '0')}`,
    };
  }

  async resolveStudent(code: string): Promise<Student> {
    const raw = code.trim();
    const clean = this.normalizeCode(code);
    if (!clean) {
      throw new BadRequestException('Student name, ID, or QR code cannot be empty');
    }

    const escapedClean = this.escapeRegex(clean);
    const escapedRaw = this.escapeRegex(raw);

    // 1. Try exact matches first: ref, exact ID, phone, email, or exact full name
    const exactStudent = await this.studentModel
      .findOne({
        $or: [
          { ref: clean },
          { id: new RegExp(`^${escapedClean}$`, 'i') },
          { id: new RegExp(`^${escapedRaw}$`, 'i') },
          { phone: clean },
          { email: clean.toLowerCase() },
          { fullName: new RegExp(`^${escapedClean}$`, 'i') },
        ],
      })
      .lean<Student>()
      .exec();

    if (exactStudent) {
      return exactStudent;
    }

    // 2. Partial name search requires at least 3 characters
    if (clean.length < 3) {
      throw new BadRequestException(
        'Please enter at least 3 characters to search by student name, or enter the full Student ID (STU-...).',
      );
    }

    // 3. For partial name search (>= 3 chars), search across students
    const findQuery = this.studentModel.find({ fullName: new RegExp(escapedClean, 'i') });
    const partialMatches =
      (typeof findQuery?.limit === 'function'
        ? await findQuery.limit(6).lean<Student[]>().exec()
        : typeof findQuery?.lean === 'function'
        ? await findQuery.lean<Student[]>().exec()
        : await findQuery?.exec?.()) ?? [];

    if (partialMatches.length === 0) {
      throw new NotFoundException('No student matches the provided name, ID, or QR code');
    }

    if (partialMatches.length > 1) {
      const names = partialMatches.map((s) => `"${s.fullName}" (${s.id})`).join(', ');
      throw new BadRequestException(
        `Multiple students matched "${clean}": ${names}. Please type more characters or enter the exact Student ID.`,
      );
    }

    return partialMatches[0];
  }

  async verifyQr(dto: VerifyQrDto): Promise<VerifyQrResponse> {
    const student = await this.resolveStudent(dto.code);

    if (student.status === 'pending') {
      await this.studentModel.updateOne({ id: student.id }, { $set: { status: 'active' } });
      student.status = 'active';
    } else if (student.status !== 'active') {
      throw new BadRequestException(
        `Student "${student.fullName}" is marked as ${student.status}. Attendance can only be verified for active students.`,
      );
    }

    const today = dto.date ?? new Date().toISOString().slice(0, 10);
    const paymentBalance = await this.computeStudentPaymentBalance(student, today);
    let enrolledInModule: boolean | undefined = undefined;
    let alreadyMarked: boolean | undefined = undefined;
    let existingAttendance: AttendanceRecord | undefined = undefined;

    if (dto.moduleId) {
      const escapedMid = this.escapeRegex(dto.moduleId);
      const targetModule = await this.moduleModel
        .findOne({
          $or: [
            { id: dto.moduleId },
            { id: new RegExp(`^${escapedMid}$`, 'i') },
            { code: new RegExp(`^${escapedMid}$`, 'i') },
          ],
        })
        .lean<CourseModule>()
        .exec();

      if (!targetModule) {
        throw new NotFoundException(`Module with ID "${dto.moduleId}" not found`);
      }

      enrolledInModule = student.moduleIds?.some(
        (mid) =>
          mid === targetModule.id ||
          mid.toLowerCase() === targetModule.id.toLowerCase() ||
          (Boolean(dto.moduleId) &&
            (mid === dto.moduleId || mid.toLowerCase() === dto.moduleId!.toLowerCase())),
      );

      if (!enrolledInModule) {
        return {
          valid: false,
          message: `Student "${student.fullName}" is not enrolled in module "${targetModule.name}" (${targetModule.code})`,
          student: {
            id: student.id,
            ref: student.ref,
            fullName: student.fullName,
            email: student.email,
            phone: student.phone,
            batch: student.batch,
            status: student.status,
            moduleIds: student.moduleIds,
            ...paymentBalance,
          },
          enrolledInModule: false,
          alreadyMarked: false,
        };
      }

      const id = `att_${student.id}_${targetModule.id}_${today}`;
      const record = await this.attendanceModel
        .findOne({
          $or: [
            { id },
            {
              studentId: student.id,
              moduleId: { $in: [targetModule.id, dto.moduleId] },
              date: today,
            },
          ],
        })
        .lean<AttendanceRecord>()
        .exec();
      alreadyMarked = !!record;
      existingAttendance = record ?? undefined;
    }

    const verificationMsg =
      alreadyMarked && existingAttendance
        ? `Student "${student.fullName}" already marked ${existingAttendance.status} via ${existingAttendance.method ?? 'manual'}`
        : 'Student verified successfully';

    return {
      valid: true,
      message: verificationMsg,
      student: {
        id: student.id,
        ref: student.ref,
        fullName: student.fullName,
        email: student.email,
        phone: student.phone,
        batch: student.batch,
        status: student.status,
        moduleIds: student.moduleIds,
        ...paymentBalance,
      },
      enrolledInModule,
      alreadyMarked,
      existingAttendance,
    };
  }

  private getMonthBounds(referenceDate: string): {
    currentMonth: string;
    lastMonth: string;
  } {
    const cleanDate = /^\d{4}-\d{2}-\d{2}$/.test(referenceDate)
      ? referenceDate
      : new Date().toISOString().slice(0, 10);
    const year = Number(cleanDate.slice(0, 4));
    const month = Number(cleanDate.slice(5, 7));
    const lastYear = month === 1 ? year - 1 : year;
    const lastMon = month === 1 ? 12 : month - 1;
    const currentMonth = `${year}-${String(month).padStart(2, '0')}`;
    const lastMonth = `${lastYear}-${String(lastMon).padStart(2, '0')}`;
    return { currentMonth, lastMonth };
  }

  private async computeStudentPaymentBalance(
    student: Pick<Student, 'id' | 'moduleIds' | 'enrollmentDate'>,
    referenceDate = new Date().toISOString().slice(0, 10),
  ): Promise<{
    feeTotal: number;
    paidTotal: number;
    outstanding: number;
    paymentStatus: 'paid' | 'partial' | 'unpaid';
    paymentMonth: string;
    currentMonthFee: number;
    currentMonthPaid: number;
    currentMonthPending: number;
    lastMonth: string;
    previousMonthFee: number;
    lastMonthPaid: number;
    lastMonthPending: number;
    enrolledLastMonth: boolean;
    totalMonthlyOutstanding: number;
  }> {
    const { currentMonth, lastMonth } = this.getMonthBounds(referenceDate);
    const [enrolledModules, tuitionTransactions] = await Promise.all([
      student.moduleIds?.length
        ? this.moduleModel
            .find({ id: { $in: student.moduleIds } })
            .select('fee')
            .lean<Array<Pick<CourseModule, 'fee'>>>()
            .exec()
        : Promise.resolve([]),
      this.transactionModel
        .find({
          studentId: student.id,
          type: TxType.INCOME,
          category: 'Tuition fees',
        })
        .select('amount date')
        .lean<Array<Pick<Transaction, 'amount' | 'date'>>>()
        .exec(),
    ]);

    const feeTotal = enrolledModules.reduce((sum, m) => sum + (m.fee ?? 0), 0);
    const paidTotal = tuitionTransactions.reduce(
      (sum, tx) => sum + (tx.amount ?? 0),
      0,
    );
    const outstanding = Math.max(0, feeTotal - paidTotal);
    const paymentStatus: 'paid' | 'partial' | 'unpaid' =
      outstanding <= 0 ? 'paid' : paidTotal > 0 ? 'partial' : 'unpaid';

    const enrolledLastMonth =
      !student.enrollmentDate || student.enrollmentDate.slice(0, 7) <= lastMonth;
    const previousMonthFee = enrolledLastMonth ? feeTotal : 0;
    const lastMonthPaid = tuitionTransactions
      .filter((tx) => typeof tx.date === 'string' && tx.date.startsWith(lastMonth))
      .reduce((sum, tx) => sum + (tx.amount ?? 0), 0);
    const lastMonthPending = Math.max(0, previousMonthFee - lastMonthPaid);

    const currentMonthFee = feeTotal;
    const currentMonthPaid = tuitionTransactions
      .filter((tx) => typeof tx.date === 'string' && tx.date.startsWith(currentMonth))
      .reduce((sum, tx) => sum + (tx.amount ?? 0), 0);
    const currentMonthPending = Math.max(0, currentMonthFee - currentMonthPaid);
    const totalMonthlyOutstanding = lastMonthPending + currentMonthPending;

    return {
      feeTotal,
      paidTotal,
      outstanding,
      paymentStatus,
      paymentMonth: currentMonth,
      currentMonthFee,
      currentMonthPaid,
      currentMonthPending,
      lastMonth,
      previousMonthFee,
      lastMonthPaid,
      lastMonthPending,
      enrolledLastMonth,
      totalMonthlyOutstanding,
    };
  }

  async markQrAttendance(dto: MarkQrAttendanceDto): Promise<MarkAttendanceResponse> {
    const student = await this.resolveStudent(dto.code);

    if (student.status === 'pending') {
      await this.studentModel.updateOne({ id: student.id }, { $set: { status: 'active' } });
      student.status = 'active';
    } else if (student.status !== 'active') {
      throw new BadRequestException(
        `Student "${student.fullName}" is marked as ${student.status}. Only active students can be marked present.`,
      );
    }

    const escapedMid = this.escapeRegex(dto.moduleId);
    const targetModule = await this.moduleModel
      .findOne({
        $or: [
          { id: dto.moduleId },
          { id: new RegExp(`^${escapedMid}$`, 'i') },
          { code: new RegExp(`^${escapedMid}$`, 'i') },
        ],
      })
      .lean<CourseModule>()
      .exec();

    if (!targetModule) {
      throw new NotFoundException(`Module with ID "${dto.moduleId}" not found`);
    }

    const isEnrolled = student.moduleIds?.some(
      (mid) =>
        mid === targetModule.id ||
        mid.toLowerCase() === targetModule.id.toLowerCase() ||
        mid === dto.moduleId ||
        mid.toLowerCase() === dto.moduleId.toLowerCase(),
    );

    if (!isEnrolled) {
      throw new BadRequestException(
        `Student "${student.fullName}" (${student.id}) is not enrolled in module "${targetModule.name}" (${targetModule.code})`,
      );
    }

    const date = dto.date ?? new Date().toISOString().slice(0, 10);
    const status = dto.status ?? AttendanceStatus.PRESENT;
    const id = `att_${student.id}_${targetModule.id}_${date}`;

    const existing = await this.attendanceModel
      .findOne({
        $or: [
          { id },
          { studentId: student.id, moduleId: targetModule.id, date },
        ],
      })
      .exec();
    let isNew = false;
    let saved: AttendanceRecord;

    if (existing) {
      existing.status = status;
      existing.method = 'qr';
      const doc = await existing.save();
      saved = typeof doc.toObject === 'function' ? doc.toObject() : (doc as unknown as AttendanceRecord);
    } else {
      isNew = true;
      const created = await this.attendanceModel.create({
        id,
        studentId: student.id,
        moduleId: targetModule.id,
        date,
        status,
        method: 'qr',
      });
      saved = typeof created.toObject === 'function' ? created.toObject() : (created as unknown as AttendanceRecord);
    }

    return {
      success: true,
      message: `${student.fullName} marked ${status} in ${targetModule.code} via QR`,
      isNew,
      record: saved,
      student: {
        id: student.id,
        fullName: student.fullName,
        batch: student.batch,
      },
      module: {
        id: targetModule.id,
        name: targetModule.name,
        code: targetModule.code,
      },
    };
  }

  async upsertAttendance(dto: UpsertAttendanceDto): Promise<MarkAttendanceResponse> {
    const student = await this.resolveStudent(dto.studentId);

    if (student.status === 'pending') {
      await this.studentModel.updateOne({ id: student.id }, { $set: { status: 'active' } });
      student.status = 'active';
    } else if (student.status !== 'active') {
      throw new BadRequestException(
        `Student "${student.fullName}" is marked as ${student.status}. Attendance can only be updated for active students.`,
      );
    }

    const escapedMid = this.escapeRegex(dto.moduleId);
    const targetModule = await this.moduleModel
      .findOne({
        $or: [
          { id: dto.moduleId },
          { id: new RegExp(`^${escapedMid}$`, 'i') },
          { code: new RegExp(`^${escapedMid}$`, 'i') },
        ],
      })
      .lean<CourseModule>()
      .exec();

    if (!targetModule) {
      throw new NotFoundException(`Module with ID "${dto.moduleId}" not found`);
    }

    const isEnrolled = student.moduleIds?.some(
      (mid) =>
        mid === targetModule.id ||
        mid.toLowerCase() === targetModule.id.toLowerCase() ||
        mid === dto.moduleId ||
        mid.toLowerCase() === dto.moduleId.toLowerCase(),
    );

    if (!isEnrolled) {
      throw new BadRequestException(
        `Student "${student.fullName}" is not enrolled in module "${targetModule.name}" (${targetModule.code})`,
      );
    }

    const date = dto.date ?? new Date().toISOString().slice(0, 10);
    const status = dto.status ?? AttendanceStatus.PRESENT;
    const method = dto.method ?? 'manual';
    const id = `att_${student.id}_${targetModule.id}_${date}`;

    const existing = await this.attendanceModel
      .findOne({
        $or: [
          { id },
          { studentId: student.id, moduleId: targetModule.id, date },
        ],
      })
      .exec();
    let isNew = false;
    let saved: AttendanceRecord;

    if (existing) {
      existing.status = status;
      existing.method = method;
      if (dto.remarks !== undefined) {
        existing.remarks = dto.remarks;
      }
      const doc = await existing.save();
      saved = typeof doc.toObject === 'function' ? doc.toObject() : (doc as unknown as AttendanceRecord);
    } else {
      isNew = true;
      const created = await this.attendanceModel.create({
        id,
        studentId: student.id,
        moduleId: targetModule.id,
        date,
        status,
        method,
        remarks: dto.remarks,
      });
      saved = typeof created.toObject === 'function' ? created.toObject() : (created as unknown as AttendanceRecord);
    }

    return {
      success: true,
      message: `${student.fullName} marked ${status} in ${targetModule.code} (${isNew ? 'new record' : 'record updated'})`,
      isNew,
      record: saved,
      student: {
        id: student.id,
        fullName: student.fullName,
        batch: student.batch,
      },
      module: {
        id: targetModule.id,
        name: targetModule.name,
        code: targetModule.code,
      },
    };
  }

  async markManualAttendance(
    dto: MarkManualAttendanceDto,
  ): Promise<MarkAttendanceResponse> {
    return this.upsertAttendance({
      studentId: dto.studentId,
      moduleId: dto.moduleId,
      date: dto.date,
      status: dto.status,
      method: dto.method,
    });
  }

  private async resolveModuleFilterIds(moduleId: string): Promise<string[]> {
    const escaped = this.escapeRegex(moduleId);
    const query = this.moduleModel.findOne?.({
      $or: [
        { id: moduleId },
        { id: new RegExp(`^${escaped}$`, 'i') },
        { code: new RegExp(`^${escaped}$`, 'i') },
      ],
    });
    const mod = query ? await query.lean<CourseModule>().exec().catch(() => null) : null;
    return [...new Set([moduleId, mod?.id, mod?.code].filter((v): v is string => Boolean(v)))];
  }

  async getDailyRoster(query: DailyRosterQueryDto): Promise<DailyRosterResponse> {
    const date = query.date ?? new Date().toISOString().slice(0, 10);

    const moduleFilterIds =
      query.moduleId && query.moduleId !== 'all'
        ? await this.resolveModuleFilterIds(query.moduleId)
        : [];
    const moduleFilterSet = new Set(moduleFilterIds.map((v) => v.toLowerCase()));

    const studentFilter: Record<string, unknown> = {
      status: { $in: ['active', 'pending'] },
    };
    if (query.batch && query.batch !== 'all') {
      studentFilter.batch = query.batch;
    }
    if (query.studentId && query.studentId !== 'all') {
      studentFilter.id = query.studentId;
    }
    if (moduleFilterIds.length > 0) {
      studentFilter.moduleIds = { $in: moduleFilterIds };
    }
    const searchTerm = (query.q || query.search)?.trim();
    let matchingModuleIds: string[] = [];
    if (searchTerm) {
      const escaped = this.escapeRegex(searchTerm);
      const matchedMods = await this.moduleModel
        .find({
          $or: [
            { name: new RegExp(escaped, 'i') },
            { code: new RegExp(escaped, 'i') },
            { id: new RegExp(escaped, 'i') },
          ],
        })
        .lean<CourseModule[]>()
        .exec();
      matchingModuleIds = matchedMods.map((m) => m.id);

      const orConditions: Array<Record<string, unknown>> = [
        { fullName: new RegExp(escaped, 'i') },
        { id: new RegExp(escaped, 'i') },
        { email: new RegExp(escaped, 'i') },
      ];
      if (matchingModuleIds.length > 0) {
        orConditions.push({ moduleIds: { $in: matchingModuleIds } });
      }
      studentFilter.$or = orConditions;
    }

    const attFilter: Record<string, unknown> = { date };
    if (moduleFilterIds.length > 0) {
      attFilter.moduleId = { $in: moduleFilterIds };
    }

    const [students, modules, records] = await Promise.all([
      this.studentModel
        .find(studentFilter)
        .select('id fullName email phone batch status moduleIds avatar')
        .lean<Student[]>()
        .exec(),
      this.moduleModel
        .find({})
        .select('id code name')
        .lean<CourseModule[]>()
        .exec(),
      this.attendanceModel.find(attFilter).lean<AttendanceRecord[]>().exec(),
    ]);

    const moduleMap = new Map<string, CourseModule>();
    for (const m of modules) {
      if (m.id) {
        moduleMap.set(m.id, m);
        moduleMap.set(m.id.toLowerCase(), m);
      }
      if (m.code) {
        moduleMap.set(m.code, m);
        moduleMap.set(m.code.toLowerCase(), m);
      }
    }

    const recordMap = new Map<string, AttendanceRecord>();
    for (const r of records) {
      recordMap.set(r.id, r);
      recordMap.set(`${r.studentId}::${r.moduleId}::${r.date}`, r);
      recordMap.set(`${r.studentId}::${r.moduleId.toLowerCase()}::${r.date}`, r);
    }

    const rows: DailyRosterEntry[] = [];
    const counts = { present: 0, absent: 0, late: 0, excused: 0 };
    let markedCount = 0;

    const isAllModules = !query.moduleId || query.moduleId === 'all';
    const seenStudentIds = new Set<string>();

    for (const student of students) {
      if (isAllModules && seenStudentIds.has(student.id)) {
        continue;
      }

      const validModules: CourseModule[] = [];
      for (const mid of student.moduleIds || []) {
        if (!isAllModules && moduleFilterSet.size > 0 && !moduleFilterSet.has(mid.toLowerCase())) {
          continue;
        }

        let mod = moduleMap.get(mid) ?? moduleMap.get(mid.toLowerCase());
        const isKnownRealModule = Boolean(mod);
        if (!mod) {
          const lower = mid.toLowerCase();
          const knownName = KNOWN_MODULE_NAMES[lower] ?? KNOWN_MODULE_NAMES[mid.replace(/^mod_/i, '').toLowerCase()];
          if (knownName) {
            mod = {
              id: mid,
              code: mid.replace(/^mod_/i, '').toUpperCase(),
              name: knownName,
            } as CourseModule;
          }
        }

        const isHexOrphan = !isKnownRealModule && /^[0-9a-f]{6,}$/i.test(mid.replace(/^mod_/i, ''));
        if (mod && !isHexOrphan) {
          const resolvedName = this.formatModuleName(mod.name || mod.id, mod.code);
          validModules.push({
            ...mod,
            name: resolvedName,
          });
        }
      }

      if (validModules.length === 0 && (student.moduleIds || []).length > 0 && isAllModules) {
        const firstMid = student.moduleIds[0];
        validModules.push({
          id: firstMid,
          code: 'GEN',
          name: this.formatModuleName(firstMid),
        } as CourseModule);
      }

      if (validModules.length === 0) {
        continue;
      }

      // If query is for 'all' modules, ensure each student appears once per record
      const modulesToUse = isAllModules ? [validModules[0]] : validModules;

      for (const mod of modulesToUse) {
        if (isAllModules && seenStudentIds.has(student.id)) {
          break;
        }

        if (searchTerm) {
          const lower = searchTerm.toLowerCase();
          const matchStudent =
            student.fullName?.toLowerCase().includes(lower) ||
            student.id?.toLowerCase().includes(lower) ||
            student.email?.toLowerCase().includes(lower) ||
            student.batch?.toLowerCase().includes(lower);
          const matchModule =
            mod.name?.toLowerCase().includes(lower) ||
            mod.code?.toLowerCase().includes(lower) ||
            mod.id?.toLowerCase().includes(lower);

          if (!matchStudent && !matchModule) {
            continue;
          }
        }

        const key = `att_${student.id}_${mod.id}_${date}`;
        const record =
          recordMap.get(key) ??
          recordMap.get(`${student.id}::${mod.id}::${date}`) ??
          recordMap.get(`${student.id}::${mod.id.toLowerCase()}::${date}`) ??
          (mod.code
            ? recordMap.get(`${student.id}::${mod.code}::${date}`) ??
              recordMap.get(`${student.id}::${mod.code.toLowerCase()}::${date}`)
            : undefined) ??
          null;

        if (record) {
          markedCount++;
          if (record.status in counts) {
            counts[record.status as keyof typeof counts]++;
          }
        }

        rows.push({
          key,
          student: {
            id: student.id,
            fullName: student.fullName,
            email: student.email,
            phone: student.phone,
            batch: student.batch,
            status: student.status,
            avatar: (student as unknown as { avatar?: string }).avatar,
          },
          module: {
            id: mod.id,
            name: mod.name,
            code: mod.code,
          },
          record,
        });

        seenStudentIds.add(student.id);
      }
    }

    return {
      date,
      moduleId: query.moduleId ?? 'all',
      batch: query.batch ?? 'all',
      totalEntries: rows.length,
      markedCount,
      unmarkedCount: rows.length - markedCount,
      counts,
      rows,
    };
  }

  async bulkMarkUnmarked(dto: BulkMarkUnmarkedDto): Promise<BulkMarkUnmarkedResponse> {
    const date = dto.date ?? new Date().toISOString().slice(0, 10);
    const status = dto.status ?? AttendanceStatus.PRESENT;
    const method = dto.method ?? 'manual';

    const studentFilter: Record<string, unknown> = {
      status: { $in: ['active', 'pending'] },
    };
    const bulkModuleIds =
      dto.moduleId && dto.moduleId !== 'all'
        ? await this.resolveModuleFilterIds(dto.moduleId)
        : [];
    const bulkModuleSet = new Set(bulkModuleIds.map((v) => v.toLowerCase()));
    if (dto.batch && dto.batch !== 'all') {
      studentFilter.batch = dto.batch;
    }
    if (bulkModuleIds.length > 0) {
      studentFilter.moduleIds = { $in: bulkModuleIds };
    }

    const students = await this.studentModel.find(studentFilter).lean<Student[]>().exec();

    const attFilter: Record<string, unknown> = { date };
    if (bulkModuleIds.length > 0) {
      attFilter.moduleId = { $in: bulkModuleIds };
    }

    const existing = await this.attendanceModel
      .find(attFilter, { id: 1, studentId: 1, moduleId: 1, date: 1 })
      .lean<AttendanceRecord[]>()
      .exec();
    const existingIds = new Set(existing.map((e) => e.id));
    const existingTriples = new Set(
      existing.map((e) => `${e.studentId}::${e.moduleId.toLowerCase()}::${e.date}`),
    );

    const toCreate: Array<{
      id: string;
      studentId: string;
      moduleId: string;
      date: string;
      status: AttendanceStatus;
      method: 'manual' | 'qr';
    }> = [];

    for (const student of students) {
      for (const mid of student.moduleIds) {
        if (bulkModuleSet.size > 0 && !bulkModuleSet.has(mid.toLowerCase())) {
          continue;
        }
        const key = `att_${student.id}_${mid}_${date}`;
        const tripleKey = `${student.id}::${mid.toLowerCase()}::${date}`;
        if (!existingIds.has(key) && !existingTriples.has(tripleKey)) {
          toCreate.push({
            id: key,
            studentId: student.id,
            moduleId: mid,
            date,
            status,
            method,
          });
        }
      }
    }

    let createdDocs: AttendanceRecord[] = [];
    if (toCreate.length > 0) {
      const inserted = await this.attendanceModel.insertMany(toCreate, { ordered: false });
      createdDocs = inserted.map((d) => (typeof d.toObject === 'function' ? d.toObject() : (d as unknown as AttendanceRecord)));
    }

    return {
      success: true,
      message: `${toCreate.length} unmarked student entries marked as ${status}`,
      date,
      moduleId: dto.moduleId ?? 'all',
      batch: dto.batch ?? 'all',
      markedCount: toCreate.length,
      records: createdDocs,
    };
  }

  async getSummaries(query: QueryAttendanceSummariesDto): Promise<AttendanceSummariesResponse> {
    const defaultRange = this.getDefaultMonthRange();
    const from = query.from ?? defaultRange.from;
    const to = query.to ?? defaultRange.to;

    const summaryModuleIds =
      query.moduleId && query.moduleId !== 'all'
        ? await this.resolveModuleFilterIds(query.moduleId)
        : [];
    const studentFilter: Record<string, unknown> = {};
    if (query.batch && query.batch !== 'all') {
      studentFilter.batch = query.batch;
    }
    if (query.studentId && query.studentId !== 'all') {
      studentFilter.id = query.studentId;
    }
    if (summaryModuleIds.length > 0) {
      studentFilter.moduleIds = { $in: summaryModuleIds };
    }
    const searchTerm = (query.q || query.search)?.trim();
    let matchingModuleIds: string[] = [];
    if (searchTerm) {
      const escaped = this.escapeRegex(searchTerm);
      const matchedMods = await this.moduleModel
        .find({
          $or: [
            { name: new RegExp(escaped, 'i') },
            { code: new RegExp(escaped, 'i') },
            { id: new RegExp(escaped, 'i') },
          ],
        })
        .lean<CourseModule[]>()
        .exec();
      matchingModuleIds = matchedMods.map((m) => m.id);

      const orConditions: Array<Record<string, unknown>> = [
        { fullName: new RegExp(escaped, 'i') },
        { id: new RegExp(escaped, 'i') },
        { email: new RegExp(escaped, 'i') },
      ];
      if (matchingModuleIds.length > 0) {
        orConditions.push({ moduleIds: { $in: matchingModuleIds } });
      }
      studentFilter.$or = orConditions;
    }

    const students = await this.studentModel.find(studentFilter).lean<Student[]>().exec();

    const attFilter: Record<string, unknown> = {
      date: { $gte: from, $lte: to },
    };
    if (summaryModuleIds.length > 0) {
      attFilter.moduleId = { $in: summaryModuleIds };
    }
    const studentIds = students.map((s) => s.id);
    attFilter.studentId = { $in: studentIds };

    const records = await this.attendanceModel.find(attFilter).lean<AttendanceRecord[]>().exec();

    const recMap = new Map<string, AttendanceRecord[]>();
    for (const r of records) {
      const list = recMap.get(r.studentId) ?? [];
      list.push(r);
      recMap.set(r.studentId, list);
    }

    const summaries: StudentAttendanceSummary[] = [];
    const overallCounts = { present: 0, absent: 0, late: 0, excused: 0, total: records.length };

    for (const s of students) {
      const list = recMap.get(s.id) ?? [];
      const c = { present: 0, absent: 0, late: 0, excused: 0, total: list.length };
      for (const r of list) {
        if (r.status in c) {
          c[r.status as keyof typeof c]++;
          overallCounts[r.status as keyof typeof c]++;
        }
      }
      const counted = c.total - c.excused;
      const attended = c.present + c.late;
      const rate = counted > 0 ? Math.round((attended / counted) * 1000) / 10 : 0;

      summaries.push({
        student: {
          id: s.id,
          fullName: s.fullName,
          email: s.email,
          batch: s.batch,
          status: s.status,
          phone: s.phone,
        },
        present: c.present,
        absent: c.absent,
        late: c.late,
        excused: c.excused,
        total: c.total,
        rate,
      });
    }

    const overallCounted = overallCounts.total - overallCounts.excused;
    const overallAttended = overallCounts.present + overallCounts.late;
    const overallRate = overallCounted > 0 ? Math.round((overallAttended / overallCounted) * 1000) / 10 : 0;

    return {
      from,
      to,
      moduleId: query.moduleId ?? 'all',
      batch: query.batch ?? 'all',
      totalStudents: summaries.length,
      overallCounts,
      overallRate,
      summaries,
    };
  }

  async getStudentHistory(
    studentId: string,
    query?: StudentHistoryQueryDto,
    user?: AuthenticatedUser,
  ): Promise<StudentHistoryResponse> {
    const student = await this.resolveStudent(studentId);

    if (user?.role === Role.STUDENT) {
      const userEmail = user.email?.trim().toLowerCase();
      if (
        student.email?.toLowerCase() !== userEmail &&
        student.id !== user.sub
      ) {
        throw new ForbiddenException(
          'You do not have permission to view another student attendance history',
        );
      }
    }

    const filter: Record<string, unknown> = { studentId: student.id };
    if (query?.moduleId && query.moduleId !== 'all') {
      filter.moduleId = query.moduleId;
    }
    if (query?.from || query?.to) {
      const dateFilter: Record<string, string> = {};
      if (query.from) dateFilter.$gte = query.from;
      if (query.to) dateFilter.$lte = query.to;
      filter.date = dateFilter;
    }

    const limit = query?.limit ?? 100;
    const records = await this.attendanceModel
      .find(filter)
      .sort({ date: -1, createdAt: -1 })
      .limit(limit)
      .lean<AttendanceRecord[]>()
      .exec();

    const moduleIds = [...new Set(records.map((r) => r.moduleId))];
    const modules = await this.moduleModel
      .find({ id: { $in: moduleIds } })
      .lean<CourseModule[]>()
      .exec();
    const modMap = new Map(modules.map((m) => [m.id, m]));

    const counts = { present: 0, absent: 0, late: 0, excused: 0, total: records.length };
    const populatedRecords: StudentHistoryRecord[] = records.map((r) => {
      if (r.status in counts) {
        counts[r.status as keyof typeof counts]++;
      }
      const m = modMap.get(r.moduleId);
      return {
        ...r,
        module: m ? { id: m.id, name: m.name, code: m.code } : undefined,
      };
    });

    const counted = counts.total - counts.excused;
    const attended = counts.present + counts.late;
    const overallRate = counted > 0 ? Math.round((attended / counted) * 1000) / 10 : 0;

    return {
      student: {
        id: student.id,
        fullName: student.fullName,
        email: student.email,
        phone: student.phone,
        batch: student.batch,
        status: student.status,
        moduleIds: student.moduleIds,
      },
      overallRate,
      counts,
      records: populatedRecords,
    };
  }

  async findAll(query: QueryAttendanceDto): Promise<AttendanceRecord[]> {
    const filter: Record<string, unknown> = {};
    if (query.studentId) filter.studentId = query.studentId;
    if (query.moduleId && query.moduleId !== 'all') {
      filter.moduleId = { $in: await this.resolveModuleFilterIds(query.moduleId) };
    }
    if (query.status) filter.status = query.status;
    if (query.method) filter.method = query.method;

    if (query.date) {
      filter.date = query.date;
    } else if (query.from || query.to) {
      const dateFilter: Record<string, string> = {};
      if (query.from) dateFilter.$gte = query.from;
      if (query.to) dateFilter.$lte = query.to;
      filter.date = dateFilter;
    }

    let chain = this.attendanceModel
      .find(filter)
      .sort({ date: -1, createdAt: -1 });

    if (query.page && query.page > 1 && query.limit) {
      chain = chain.skip((query.page - 1) * query.limit);
    }
    if (query.limit) {
      chain = chain.limit(query.limit);
    }

    return chain
      .lean<AttendanceRecord[]>()
      .exec();
  }

  async findById(id: string): Promise<AttendanceRecord> {
    const record = await this.attendanceModel.findOne({ id }).lean<AttendanceRecord>().exec();
    if (!record) {
      throw new NotFoundException(`Attendance record "${id}" not found`);
    }
    return record;
  }

  async getStats(date?: string, moduleId?: string): Promise<AttendanceStatsResponse> {
    const today = date ?? new Date().toISOString().slice(0, 10);
    const filter: Record<string, unknown> = { date: today };
    if (moduleId && moduleId !== 'all') filter.moduleId = moduleId;

    const records = await this.attendanceModel
      .find(filter)
      .lean<AttendanceRecord[]>()
      .exec();

    const counts = {
      present: 0,
      absent: 0,
      late: 0,
      excused: 0,
      total: records.length,
    };

    for (const r of records) {
      if (r.status in counts) {
        counts[r.status as keyof typeof counts]++;
      }
    }

    const counted = records.filter((r) => r.status !== AttendanceStatus.EXCUSED).length;
    const attended = counts.present + counts.late;
    const rate = counted > 0 ? Math.round((attended / counted) * 1000) / 10 : 0;

    return {
      date: today,
      moduleId: moduleId ?? 'all',
      counts,
      rate,
      records,
    };
  }

  async delete(id: string): Promise<{ deleted: true; id: string }> {
    const res = await this.attendanceModel.deleteOne({ id }).exec();
    if (res.deletedCount === 0) {
      throw new NotFoundException(`Attendance record "${id}" not found`);
    }
    return { deleted: true, id };
  }
}
