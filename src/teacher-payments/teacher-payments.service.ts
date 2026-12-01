import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { TxType } from '../enums/status.enum.js';
import {
  Transaction,
  type TransactionDocument,
} from '../finance/schemas/transaction.schema.js';
import {
  Counter,
  type CounterDocument,
} from '../students/schemas/counter.schema.js';
import { Teacher, type TeacherDocument } from '../teachers/schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import type { CreateTeacherPaymentDto } from './dto/create-teacher-payment.dto.js';
import type {
  AdminTeacherPaymentsQueryDto,
  TeacherMyPaymentsQueryDto,
} from './dto/query-teacher-payment.dto.js';
import type { UpdateTeacherPaymentDto } from './dto/update-teacher-payment.dto.js';
import {
  TeacherPayment,
  type TeacherPaymentDocument,
  type TeacherPaymentStatus,
} from './schemas/teacher-payment.schema.js';

export interface TeacherPaymentTeacherInfo {
  id: string;
  fullName: string;
  email: string;
  phone: string;
  specialization: string;
}

export interface TeacherPaymentItem {
  id: string;
  receiptNo: string | null;
  teacherId: string;
  period: string;
  baseSalary: number;
  allowances: number;
  deductions: number;
  netAmount: number;
  paymentMethod: string;
  paymentDate: string | null;
  referenceNo: string;
  status: TeacherPaymentStatus;
  notes: string;
  logAsExpense: boolean;
  transactionId: string | null;
  paidBy: string | null;
  createdAt?: Date;
  updatedAt?: Date;
  teacher?: TeacherPaymentTeacherInfo | null;
}

export interface TeacherPaymentsSummary {
  totalPaid: number;
  monthlyAverage: number;
  pending: number;
}

export interface MyTeacherPaymentsResponse {
  items: TeacherPaymentItem[];
  summary: TeacherPaymentsSummary;
}

export interface AdminTeacherPaymentsResponse {
  items: TeacherPaymentItem[];
  summary: TeacherPaymentsSummary & { totalCount: number };
}

type TeacherPaymentLean = TeacherPayment & {
  _id?: Types.ObjectId;
  createdAt?: Date;
  updatedAt?: Date;
};

@Injectable()
export class TeacherPaymentsService {
  constructor(
    @InjectModel(TeacherPayment.name)
    private readonly teacherPaymentModel: Model<TeacherPaymentDocument>,
    @InjectModel(Teacher.name)
    private readonly teacherModel: Model<TeacherDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Transaction.name)
    private readonly transactionModel: Model<TransactionDocument>,
    @InjectModel(Counter.name)
    private readonly counterModel: Model<CounterDocument>,
  ) {}

  async getMyPayments(
    user: AuthenticatedUser,
    query: TeacherMyPaymentsQueryDto = {},
  ): Promise<MyTeacherPaymentsResponse> {
    const teacherId = await this.resolveTeacherIdForUser(user);
    const filter: Record<string, unknown> = { teacherId };

    if (query.year) {
      Object.assign(filter, this.buildYearFilter(query.year));
    }

    const docs = await this.teacherPaymentModel
      .find(filter)
      .sort({ period: -1, paymentDate: -1, createdAt: -1 })
      .lean<TeacherPaymentLean[]>()
      .exec();

    const items = await this.enrichWithTeachers(docs);
    return {
      items,
      summary: this.computeSummary(items),
    };
  }

  async getMyPaymentById(
    user: AuthenticatedUser,
    id: string,
  ): Promise<TeacherPaymentItem> {
    const teacherId = await this.resolveTeacherIdForUser(user);
    const doc = await this.teacherPaymentModel
      .findOne(this.buildPaymentIdFilter(id))
      .lean<TeacherPaymentLean>()
      .exec();

    if (!doc) {
      throw new NotFoundException(`Teacher payment "${id}" not found`);
    }

    if (doc.teacherId !== teacherId) {
      throw new ForbiddenException(
        'You do not have permission to view this payment record',
      );
    }

    const [enriched] = await this.enrichWithTeachers([doc]);
    return enriched;
  }

  async findAll(
    query: AdminTeacherPaymentsQueryDto = {},
  ): Promise<AdminTeacherPaymentsResponse> {
    const filter: Record<string, unknown> = {};

    if (query.teacherId) {
      filter.teacherId = query.teacherId;
    }
    if (query.period) {
      filter.period = query.period;
    }
    if (query.status) {
      filter.status = query.status;
    }
    if (query.year) {
      Object.assign(filter, this.buildYearFilter(query.year));
    }

    const docs = await this.teacherPaymentModel
      .find(filter)
      .sort({ period: -1, paymentDate: -1, createdAt: -1 })
      .lean<TeacherPaymentLean[]>()
      .exec();

    const items = await this.enrichWithTeachers(docs);
    return {
      items,
      summary: {
        ...this.computeSummary(items),
        totalCount: items.length,
      },
    };
  }

  async findOne(id: string): Promise<TeacherPaymentItem> {
    const doc = await this.teacherPaymentModel
      .findOne(this.buildPaymentIdFilter(id))
      .lean<TeacherPaymentLean>()
      .exec();

    if (!doc) {
      throw new NotFoundException(`Teacher payment "${id}" not found`);
    }

    const [enriched] = await this.enrichWithTeachers([doc]);
    return enriched;
  }

  async create(
    dto: CreateTeacherPaymentDto,
    paidBy?: string,
    now = new Date(),
  ): Promise<TeacherPaymentItem> {
    const teacher = await this.findTeacherByIdOrObjectId(dto.teacherId);
    const allowances = dto.allowances ?? 0;
    const deductions = dto.deductions ?? 0;
    const netAmount =
      dto.netAmount ?? Math.max(0, dto.baseSalary + allowances - deductions);
    const status: TeacherPaymentStatus = dto.status ?? 'pending';
    const paymentMethod = dto.paymentMethod ?? 'Bank Transfer';
    const logAsExpense = Boolean(dto.logAsExpense);

    const year = this.resolveSequenceYear(dto.paymentDate, now);
    const paymentId = await this.generateSequenceId('teacher_payment', 'TPAY', year);

    let receiptNo: string | undefined;
    let paymentDate = dto.paymentDate;
    let transactionId: string | undefined;

    if (status === 'paid') {
      receiptNo = await this.generateSequenceId('teacher_receipt', 'TCH-RCP', year);
      paymentDate = paymentDate ?? this.todayIso(now);

      if (logAsExpense) {
        transactionId = await this.createLecturerExpenseTransaction(
          teacher,
          dto.period,
          netAmount,
          paymentDate,
          paymentMethod,
          dto.notes ?? '',
          year,
        );
      }
    }

    const created = await this.teacherPaymentModel.create({
      id: paymentId,
      ...(receiptNo ? { receiptNo } : {}),
      teacherId: teacher.id,
      period: dto.period,
      baseSalary: dto.baseSalary,
      allowances,
      deductions,
      netAmount,
      paymentMethod,
      ...(paymentDate ? { paymentDate } : {}),
      referenceNo: dto.referenceNo ?? '',
      status,
      notes: dto.notes ?? '',
      logAsExpense,
      ...(transactionId ? { transactionId } : {}),
      ...(paidBy ? { paidBy } : {}),
    });

    const plain =
      typeof (created as { toObject?: () => TeacherPaymentLean }).toObject === 'function'
        ? (created as { toObject: () => TeacherPaymentLean }).toObject()
        : (created as unknown as TeacherPaymentLean);

    return this.toItem(plain, {
      id: teacher.id,
      fullName: teacher.fullName,
      email: teacher.email,
      phone: teacher.phone,
      specialization: teacher.specialization,
    });
  }

  async update(
    id: string,
    dto: UpdateTeacherPaymentDto,
    now = new Date(),
  ): Promise<TeacherPaymentItem> {
    const existing = await this.teacherPaymentModel
      .findOne(this.buildPaymentIdFilter(id))
      .lean<TeacherPaymentLean & { _id: Types.ObjectId }>()
      .exec();

    if (!existing) {
      throw new NotFoundException(`Teacher payment "${id}" not found`);
    }

    const setFields: Record<string, unknown> = {};
    const unsetFields: Record<string, 1> = {};

    const nextBaseSalary = dto.baseSalary ?? existing.baseSalary;
    const nextAllowances = dto.allowances ?? existing.allowances ?? 0;
    const nextDeductions = dto.deductions ?? existing.deductions ?? 0;

    let nextNetAmount = dto.netAmount ?? existing.netAmount;
    const salaryComponentChanged =
      dto.baseSalary !== undefined ||
      dto.allowances !== undefined ||
      dto.deductions !== undefined;
    if (dto.netAmount === undefined && salaryComponentChanged) {
      nextNetAmount = Math.max(0, nextBaseSalary + nextAllowances - nextDeductions);
    }

    if (dto.period !== undefined) setFields.period = dto.period;
    if (dto.baseSalary !== undefined) setFields.baseSalary = dto.baseSalary;
    if (dto.allowances !== undefined) setFields.allowances = dto.allowances;
    if (dto.deductions !== undefined) setFields.deductions = dto.deductions;
    if (dto.netAmount !== undefined || salaryComponentChanged) {
      setFields.netAmount = nextNetAmount;
    }
    if (dto.paymentMethod !== undefined) setFields.paymentMethod = dto.paymentMethod;
    if (dto.paymentDate !== undefined) setFields.paymentDate = dto.paymentDate;
    if (dto.referenceNo !== undefined) setFields.referenceNo = dto.referenceNo;
    if (dto.status !== undefined) setFields.status = dto.status;
    if (dto.notes !== undefined) setFields.notes = dto.notes;
    if (dto.logAsExpense !== undefined) setFields.logAsExpense = dto.logAsExpense;

    const targetStatus: TeacherPaymentStatus = dto.status ?? existing.status;
    const targetLogAsExpense = dto.logAsExpense ?? existing.logAsExpense;
    const targetMethod = dto.paymentMethod ?? existing.paymentMethod;
    const targetPeriod = dto.period ?? existing.period;
    const targetNotes = dto.notes ?? existing.notes ?? '';
    let targetPaymentDate = dto.paymentDate ?? existing.paymentDate;
    const year = this.resolveSequenceYear(targetPaymentDate, now);

    if (targetStatus === 'paid') {
      if (!existing.receiptNo) {
        setFields.receiptNo = await this.generateSequenceId(
          'teacher_receipt',
          'TCH-RCP',
          year,
        );
      }

      if (!targetPaymentDate) {
        targetPaymentDate = this.todayIso(now);
        setFields.paymentDate = targetPaymentDate;
      }

      if (targetLogAsExpense) {
        const teacher = await this.teacherModel
          .findOne({ id: existing.teacherId })
          .select('id fullName')
          .lean<Pick<Teacher, 'id' | 'fullName'>>()
          .exec();
        const description = this.buildExpenseDescription(
          targetPeriod,
          teacher?.fullName ?? existing.teacherId,
          existing.teacherId,
          targetNotes,
        );

        if (existing.transactionId) {
          const updatedTx = await this.transactionModel
            .findOneAndUpdate(
              { id: existing.transactionId },
              {
                $set: {
                  amount: nextNetAmount,
                  date: targetPaymentDate,
                  method: targetMethod,
                  description,
                },
              },
              { returnDocument: 'after' },
            )
            .lean()
            .exec();

          if (!updatedTx) {
            setFields.transactionId = await this.createLecturerExpenseTransaction(
              {
                id: existing.teacherId,
                fullName: teacher?.fullName ?? existing.teacherId,
              },
              targetPeriod,
              nextNetAmount,
              targetPaymentDate,
              targetMethod,
              targetNotes,
              year,
            );
          }
        } else {
          setFields.transactionId = await this.createLecturerExpenseTransaction(
            {
              id: existing.teacherId,
              fullName: teacher?.fullName ?? existing.teacherId,
            },
            targetPeriod,
            nextNetAmount,
            targetPaymentDate,
            targetMethod,
            targetNotes,
            year,
          );
        }
      } else if (existing.transactionId) {
        await this.transactionModel.deleteOne({ id: existing.transactionId }).exec();
        unsetFields.transactionId = 1;
      }
    } else if (existing.transactionId) {
      await this.transactionModel.deleteOne({ id: existing.transactionId }).exec();
      unsetFields.transactionId = 1;
    }

    let updated: TeacherPaymentLean = existing;
    if (
      Object.keys(setFields).length > 0 ||
      Object.keys(unsetFields).length > 0
    ) {
      const updateQuery: Record<string, unknown> = {};
      if (Object.keys(setFields).length > 0) updateQuery.$set = setFields;
      if (Object.keys(unsetFields).length > 0) updateQuery.$unset = unsetFields;

      const doc = await this.teacherPaymentModel
        .findOneAndUpdate({ _id: existing._id }, updateQuery, {
          returnDocument: 'after',
        })
        .lean<TeacherPaymentLean>()
        .exec();

      if (!doc) {
        throw new NotFoundException(`Teacher payment "${id}" not found`);
      }
      updated = doc;
    }

    const [enriched] = await this.enrichWithTeachers([updated]);
    return enriched;
  }

  async remove(id: string): Promise<{ deleted: true; id: string }> {
    const existing = await this.teacherPaymentModel
      .findOne(this.buildPaymentIdFilter(id))
      .lean<TeacherPaymentLean & { _id: Types.ObjectId }>()
      .exec();

    if (!existing) {
      throw new NotFoundException(`Teacher payment "${id}" not found`);
    }

    if (existing.transactionId) {
      await this.transactionModel.deleteOne({ id: existing.transactionId }).exec();
    }

    await this.teacherPaymentModel.deleteOne({ _id: existing._id }).exec();
    return { deleted: true, id: existing.id };
  }

  private async resolveTeacherIdForUser(user: AuthenticatedUser): Promise<string> {
    const userDoc = await this.userModel
      .findOne({ id: user.sub })
      .select('id teacherId email')
      .lean<Pick<User, 'id' | 'teacherId' | 'email'>>()
      .exec();

    if (userDoc?.teacherId) {
      return userDoc.teacherId;
    }

    const lookupEmail = (userDoc?.email || user.email || '').trim().toLowerCase();
    if (lookupEmail) {
      const teacherDoc = await this.teacherModel
        .findOne({ email: lookupEmail })
        .select('id')
        .lean<Pick<Teacher, 'id'>>()
        .exec();
      if (teacherDoc?.id) {
        return teacherDoc.id;
      }
    }

    throw new NotFoundException('Teacher profile not found for this account');
  }

  private async findTeacherByIdOrObjectId(
    idOrObjectId: string,
  ): Promise<TeacherPaymentTeacherInfo> {
    const trimmed = idOrObjectId.trim();
    const filter: Record<string, unknown> =
      /^[0-9a-fA-F]{24}$/.test(trimmed) && Types.ObjectId.isValid(trimmed)
        ? { $or: [{ id: trimmed }, { _id: new Types.ObjectId(trimmed) }] }
        : { id: trimmed };

    const teacher = await this.teacherModel
      .findOne(filter)
      .select('id fullName email phone specialization')
      .lean<TeacherPaymentTeacherInfo>()
      .exec();

    if (!teacher) {
      throw new NotFoundException(`Teacher "${idOrObjectId}" not found`);
    }

    return teacher;
  }

  private async enrichWithTeachers(
    docs: TeacherPaymentLean[],
  ): Promise<TeacherPaymentItem[]> {
    if (docs.length === 0) return [];

    const teacherIds = Array.from(new Set(docs.map((d) => d.teacherId).filter(Boolean)));
    const teachers =
      teacherIds.length > 0
        ? await this.teacherModel
            .find({ id: { $in: teacherIds } })
            .select('id fullName email phone specialization')
            .lean<TeacherPaymentTeacherInfo[]>()
            .exec()
        : [];

    const teacherById = new Map(teachers.map((t) => [t.id, t]));
    return docs.map((doc) => this.toItem(doc, teacherById.get(doc.teacherId) ?? null));
  }

  private toItem(
    p: TeacherPaymentLean,
    teacher?: TeacherPaymentTeacherInfo | null,
  ): TeacherPaymentItem {
    return {
      id: p.id,
      receiptNo: p.receiptNo ?? null,
      teacherId: p.teacherId,
      period: p.period,
      baseSalary: p.baseSalary,
      allowances: p.allowances ?? 0,
      deductions: p.deductions ?? 0,
      netAmount: p.netAmount,
      paymentMethod: p.paymentMethod ?? 'Bank Transfer',
      paymentDate: p.paymentDate ?? null,
      referenceNo: p.referenceNo ?? '',
      status: p.status,
      notes: p.notes ?? '',
      logAsExpense: Boolean(p.logAsExpense),
      transactionId: p.transactionId ?? null,
      paidBy: p.paidBy ?? null,
      ...(p.createdAt !== undefined ? { createdAt: p.createdAt } : {}),
      ...(p.updatedAt !== undefined ? { updatedAt: p.updatedAt } : {}),
      ...(teacher !== undefined ? { teacher } : {}),
    };
  }

  private computeSummary(items: TeacherPaymentItem[]): TeacherPaymentsSummary {
    const paidItems = items.filter((i) => i.status === 'paid');
    const totalPaid = paidItems.reduce((sum, i) => sum + i.netAmount, 0);
    const distinctPaidPeriods =
      new Set(paidItems.map((i) => i.period)).size || paidItems.length;
    const monthlyAverage =
      paidItems.length > 0
        ? Math.round((totalPaid / distinctPaidPeriods) * 100) / 100
        : 0;
    const pending = items
      .filter((i) => i.status === 'pending' || i.status === 'processing')
      .reduce((sum, i) => sum + i.netAmount, 0);

    return { totalPaid, monthlyAverage, pending };
  }

  private buildPaymentIdFilter(idOrReceiptOrObjectId: string): Record<string, unknown> {
    const trimmed = idOrReceiptOrObjectId.trim();
    if (/^[0-9a-fA-F]{24}$/.test(trimmed) && Types.ObjectId.isValid(trimmed)) {
      return {
        $or: [
          { id: trimmed },
          { receiptNo: trimmed },
          { _id: new Types.ObjectId(trimmed) },
        ],
      };
    }
    return { $or: [{ id: trimmed }, { receiptNo: trimmed }] };
  }

  private buildYearFilter(year: string): Record<string, unknown> {
    const escaped = year.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return {
      $or: [
        { period: new RegExp(`\\b${escaped}\\b`) },
        { paymentDate: new RegExp(`^${escaped}`) },
      ],
    };
  }

  private buildExpenseDescription(
    period: string,
    teacherName: string,
    teacherId: string,
    notes: string,
  ): string {
    const cleanNotes = notes.trim();
    if (cleanNotes) return cleanNotes;
    return `Teacher salary (${period}) - ${teacherName} (${teacherId})`;
  }

  private async createLecturerExpenseTransaction(
    teacher: Pick<TeacherPaymentTeacherInfo, 'id' | 'fullName'>,
    period: string,
    amount: number,
    date: string,
    method: string,
    notes: string,
    year: number,
  ): Promise<string> {
    const txId = await this.generateSequenceId('transaction', 'TX', year);
    const description = this.buildExpenseDescription(
      period,
      teacher.fullName,
      teacher.id,
      notes,
    );

    await this.transactionModel.create({
      id: txId,
      type: TxType.EXPENSE,
      category: 'Lecturer fees',
      amount,
      date,
      description,
      method,
    });

    return txId;
  }

  private resolveSequenceYear(paymentDate: string | undefined, now: Date): number {
    if (paymentDate && /^\d{4}/.test(paymentDate)) {
      return Number(paymentDate.slice(0, 4));
    }
    return now.getUTCFullYear();
  }

  private todayIso(now: Date): string {
    return new Date(
      Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
    )
      .toISOString()
      .slice(0, 10);
  }

  private async generateSequenceId(
    counterPrefix: 'teacher_payment' | 'teacher_receipt' | 'transaction',
    idPrefix: 'TPAY' | 'TCH-RCP' | 'TX',
    year: number,
  ): Promise<string> {
    const counter = await this.counterModel
      .findOneAndUpdate(
        { _id: `${counterPrefix}:${year}` },
        { $inc: { seq: 1 } },
        { upsert: true, returnDocument: 'after' },
      )
      .lean()
      .exec();

    const seq = counter?.seq ?? 1;
    return `${idPrefix}-${year}-${String(seq).padStart(3, '0')}`;
  }
}
