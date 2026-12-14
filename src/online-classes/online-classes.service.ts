import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import type { Model } from 'mongoose';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Role } from '../enums/role.enum.js';
import {
  CourseModule,
  type CourseModuleDocument,
} from '../modules/schemas/module.schema.js';
import {
  Notification,
  type NotificationDocument,
} from '../notifications/schemas/notification.schema.js';
import { Counter, type CounterDocument } from '../students/schemas/counter.schema.js';
import { Student, type StudentDocument } from '../students/schemas/student.schema.js';
import { Teacher, type TeacherDocument } from '../teachers/schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import { ClassStatus, ClassType } from '../enums/status.enum.js';
import { CreateOnlineClassDto } from './dto/create-online-class.dto.js';
import { QueryOnlineClassDto } from './dto/query-online-class.dto.js';
import { UpdateOnlineClassDto } from './dto/update-online-class.dto.js';
import {
  OnlineClass,
  type OnlineClassDocument,
} from './schemas/online-class.schema.js';

@Injectable()
export class OnlineClassesService {
  private readonly logger = new Logger(OnlineClassesService.name);

  constructor(
    @InjectModel(OnlineClass.name)
    private readonly onlineClassModel: Model<OnlineClassDocument>,
    @InjectModel(Notification.name)
    private readonly notificationModel: Model<NotificationDocument>,
    @Optional()
    @InjectModel(Counter.name)
    private readonly counterModel?: Model<CounterDocument>,
    @Optional()
    @InjectModel(CourseModule.name)
    private readonly moduleModel?: Model<CourseModuleDocument>,
    @Optional()
    @InjectModel(User.name)
    private readonly userModel?: Model<UserDocument>,
    @Optional()
    @InjectModel(Teacher.name)
    private readonly teacherModel?: Model<TeacherDocument>,
    @Optional()
    @InjectModel(Student.name)
    private readonly studentModel?: Model<StudentDocument>,
  ) {}

  async findAll(
    query?: QueryOnlineClassDto,
    user?: AuthenticatedUser,
  ): Promise<OnlineClass[]> {
    const filter: Record<string, unknown> = {};

    if (query?.teacherId && query.teacherId !== 'all') {
      filter.teacherId = query.teacherId;
    }
    if (query?.moduleId && query.moduleId !== 'all') {
      filter.moduleId = query.moduleId;
    }
    if (query?.batch && query.batch !== 'all') {
      filter.batch = query.batch;
    }
    if (query?.status) {
      filter.status = query.status;
    }
    if (query?.classType && query.classType !== 'all') {
      filter.classType = query.classType;
    }

    if (user?.role === Role.TEACHER) {
      const resolvedTeacherId = await this.resolveTeacherIdForUser(user);
      if (!resolvedTeacherId) {
        return [];
      }
      filter.teacherId = resolvedTeacherId;
    } else if (user?.role === Role.STUDENT) {
      const student = await this.resolveStudentForUser(user);
      const enrolledIds = student?.moduleIds ?? [];
      if (!student || enrolledIds.length === 0) {
        return [];
      }
      if (query?.moduleId && query.moduleId !== 'all') {
        if (!enrolledIds.includes(query.moduleId)) {
          return [];
        }
        filter.moduleId = query.moduleId;
      } else {
        filter.moduleId = { $in: enrolledIds };
      }
      if (student.batch) {
        filter.batch = student.batch;
      }
    }

    if (query?.from || query?.to) {
      const fromNorm = query.from ? this.normalizeRangeBound(query.from, 'start') : undefined;
      const toNorm = query.to ? this.normalizeRangeBound(query.to, 'end') : undefined;
      if (fromNorm) {
        filter.end = { $gte: fromNorm };
      }
      if (toNorm) {
        filter.start = { $lte: toNorm };
      }
    }

    if (query?.q) {
      const q = query.q.trim();
      const regex = new RegExp(q, 'i');
      filter.$or = [
        { title: regex },
        { batch: regex },
        { link: regex },
        { hall: regex },
      ];
    }

    return this.onlineClassModel
      .find(filter)
      .sort({ start: 1 })
      .lean<OnlineClass[]>()
      .exec();
  }

  async findById(id: string): Promise<OnlineClass> {
    const onlineClass = await this.onlineClassModel
      .findOne({ id })
      .lean<OnlineClass>()
      .exec();

    if (!onlineClass) {
      throw new NotFoundException(`Online class with ID "${id}" not found`);
    }

    return onlineClass;
  }

  async create(dto: CreateOnlineClassDto): Promise<OnlineClass> {
    this.validateStartEnd(dto.start, dto.end);
    this.validateNotInPast(dto.start, 'Cannot schedule a class in the past');

    const classType = dto.classType ?? ClassType.ONLINE;
    if (classType === ClassType.ONLINE && !dto.link?.trim()) {
      throw new BadRequestException('Meeting link is required for online classes');
    }
    if (classType === ClassType.PHYSICAL && !dto.hall?.trim()) {
      throw new BadRequestException('Hall name is required for physical classes');
    }

    const id = await this.generateSequenceId('online_class', 'CLS');
    const resolvedTeacherId = await this.resolveClassTeacherId(
      dto.moduleId.trim(),
      dto.teacherId.trim(),
    );

    const created = await this.onlineClassModel.create({
      id,
      title: dto.title.trim(),
      classType,
      hall: dto.hall?.trim() ?? '',
      moduleId: dto.moduleId.trim(),
      teacherId: resolvedTeacherId,
      batch: dto.batch.trim(),
      start: dto.start.trim(),
      end: dto.end.trim(),
      link: dto.link?.trim() ?? '',
      description: dto.description?.trim() ?? '',
      status: dto.status ?? ClassStatus.SCHEDULED,
    });

    const saved: OnlineClass =
      typeof created.toObject === 'function'
        ? (created.toObject() as OnlineClass)
        : (created as unknown as OnlineClass);

    // Create automated notification for scheduled class
    try {
      if (typeof this.notificationModel?.create === 'function') {
        const notifId = await this.generateSequenceId('notification', 'NTF');
        const locSub =
          saved.classType === ClassType.PHYSICAL && saved.hall
            ? `${saved.batch} · ${saved.hall} · ${saved.start.replace('T', ' ')}`
            : `${saved.batch} · ${saved.start.replace('T', ' ')}`;

        await this.notificationModel.create({
          id: notifId,
          type: 'class',
          title: `Class Scheduled: ${saved.title}`,
          subtitle: locSub,
          link: '/dashboard/classes',
          read: false,
        });
      }
    } catch (err) {
      this.logger.warn(`Failed to create class notification: ${err}`);
    }

    return saved;
  }

  async update(id: string, dto: UpdateOnlineClassDto): Promise<OnlineClass> {
    const existing = await this.onlineClassModel.findOne({ id }).exec();
    if (!existing) {
      throw new NotFoundException(`Online class with ID "${id}" not found`);
    }

    const nextStart = dto.start ?? existing.start;
    const nextEnd = dto.end ?? existing.end;
    this.validateStartEnd(nextStart, nextEnd);

    // Protection: Prevent editing or rescheduling classes that have already ended or completed
    const nowMs = Date.now();
    const existingEnded =
      existing.status === ClassStatus.COMPLETED ||
      new Date(existing.end).getTime() < nowMs;
    const isRescheduling = dto.start !== undefined || dto.end !== undefined;
    if (isRescheduling && existingEnded) {
      throw new BadRequestException('Cannot reschedule a class that has already ended');
    }

    const hasOtherDetailEdit =
      dto.title !== undefined ||
      dto.classType !== undefined ||
      dto.hall !== undefined ||
      dto.moduleId !== undefined ||
      dto.teacherId !== undefined ||
      dto.batch !== undefined ||
      dto.link !== undefined ||
      dto.description !== undefined;

    if (hasOtherDetailEdit && existingEnded) {
      throw new BadRequestException('Cannot edit a class that has already finished');
    }
    if (
      isRescheduling &&
      (new Date(nextStart).getTime() < nowMs || new Date(nextEnd).getTime() < nowMs)
    ) {
      throw new BadRequestException('Cannot move class to a past time');
    }
    if (dto.status === ClassStatus.COMPLETED) {
      const effectiveStart = dto.start ?? existing.start;
      if (new Date(effectiveStart).getTime() > nowMs) {
        throw new BadRequestException('Cannot mark a future class as completed before its date');
      }
    }

    if (dto.title !== undefined) existing.title = dto.title.trim();
    if (dto.classType !== undefined) existing.classType = dto.classType;
    if (dto.hall !== undefined) existing.hall = dto.hall.trim();
    if (dto.moduleId !== undefined) existing.moduleId = dto.moduleId.trim();
    if (dto.teacherId !== undefined) existing.teacherId = dto.teacherId.trim();
    if (dto.batch !== undefined) existing.batch = dto.batch.trim();
    if (dto.start !== undefined) existing.start = dto.start.trim();
    if (dto.end !== undefined) existing.end = dto.end.trim();
    if (dto.link !== undefined) existing.link = dto.link.trim();
    if (dto.description !== undefined) existing.description = dto.description.trim();
    if (dto.status !== undefined) existing.status = dto.status;

    const saved = await existing.save();
    return typeof saved.toObject === 'function'
      ? (saved.toObject() as OnlineClass)
      : (saved as unknown as OnlineClass);
  }

  async delete(id: string): Promise<{ deleted: true; id: string }> {
    const res = await this.onlineClassModel.deleteOne({ id }).exec();
    if (res.deletedCount === 0) {
      throw new NotFoundException(`Online class with ID "${id}" not found`);
    }

    // Cascade delete notifications for this class (Bug_021 fix)
    try {
      await this.notificationModel
        .deleteMany({
          $or: [
            { id },
            { id: `cls_${id}` },
            { id: { $regex: id } },
            { 'metadata.classId': id },
            { link: { $regex: id } },
          ],
        })
        .exec();
    } catch (err) {
      this.logger.warn(
        `Failed to cascade delete class notifications for ${id}: ${err}`,
      );
    }

    return { deleted: true, id };
  }

  private validateNotInPast(start: string, message: string): void {
    const startTime = new Date(start).getTime();
    if (Number.isFinite(startTime) && startTime < Date.now()) {
      throw new BadRequestException(message);
    }
  }

  private validateStartEnd(start: string, end: string): void {
    const startTime = new Date(start).getTime();
    const endTime = new Date(end).getTime();

    if (Number.isNaN(startTime) || Number.isNaN(endTime)) {
      throw new BadRequestException('Start and end must be valid date-time strings');
    }

    if (startTime >= endTime) {
      throw new BadRequestException(
        'Class start time must be before class end time',
      );
    }
  }

  private normalizeRangeBound(value: string, bound: 'start' | 'end'): string {
    const trimmed = value.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      return bound === 'start' ? `${trimmed}T00:00` : `${trimmed}T23:59`;
    }
    return trimmed;
  }

  private async generateSequenceId(
    counterKey: 'online_class' | 'notification',
    prefix: 'CLS' | 'NTF',
  ): Promise<string> {
    if (this.counterModel) {
      const counter = await this.counterModel
        .findOneAndUpdate(
          { _id: counterKey },
          { $inc: { seq: 1 } },
          { upsert: true, returnDocument: 'after' },
        )
        .lean()
        .exec();
      const seq = counter?.seq ?? 1;
      return `${prefix}-${String(seq).padStart(3, '0')}`;
    }

    return `${prefix}-001`;
  }

  private async resolveClassTeacherId(
    moduleId: string,
    fallbackTeacherId: string,
  ): Promise<string> {
    if (this.moduleModel) {
      const mod = await this.moduleModel
        .findOne({ $or: [{ id: moduleId }, { code: moduleId.toUpperCase() }] })
        .select('teacherId')
        .lean<Pick<CourseModule, 'teacherId'>>()
        .exec();
      if (mod?.teacherId) {
        return mod.teacherId;
      }
    }

    if (this.userModel && fallbackTeacherId.startsWith('USR-')) {
      const userDoc = await this.userModel
        .findOne({ id: fallbackTeacherId })
        .select('teacherId')
        .lean<Pick<User, 'teacherId'>>()
        .exec();
      if (userDoc?.teacherId) {
        return userDoc.teacherId;
      }
    }

    return fallbackTeacherId;
  }

  private async resolveTeacherIdForUser(
    user: AuthenticatedUser,
  ): Promise<string | null> {
    if (this.userModel) {
      const userDoc = await this.userModel
        .findOne({ id: user.sub })
        .select('teacherId email')
        .lean<Pick<User, 'teacherId' | 'email'>>()
        .exec();
      if (userDoc?.teacherId) {
        return userDoc.teacherId;
      }
    }

    const email = user.email?.trim().toLowerCase();
    if (this.teacherModel && email) {
      const teacherDoc = await this.teacherModel
        .findOne({ email })
        .select('id')
        .lean<Pick<Teacher, 'id'>>()
        .exec();
      if (teacherDoc?.id) {
        return teacherDoc.id;
      }
    }

    return null;
  }

  private async resolveStudentForUser(
    user: AuthenticatedUser,
  ): Promise<Pick<Student, 'id' | 'moduleIds' | 'batch'> | null> {
    let studentId: string | null = null;
    if (this.userModel) {
      const userDoc = await this.userModel
        .findOne({ id: user.sub })
        .select('studentId')
        .lean<Pick<User, 'studentId'>>()
        .exec();
      studentId = userDoc?.studentId ?? null;
    }

    if (!this.studentModel) return null;
    if (studentId) {
      return this.studentModel
        .findOne({ id: studentId })
        .select('id moduleIds batch')
        .lean<Pick<Student, 'id' | 'moduleIds' | 'batch'>>()
        .exec();
    }

    const email = user.email?.trim().toLowerCase();
    if (email) {
      return this.studentModel
        .findOne({ email })
        .select('id moduleIds batch')
        .lean<Pick<Student, 'id' | 'moduleIds' | 'batch'>>()
        .exec();
    }

    return null;
  }
}
