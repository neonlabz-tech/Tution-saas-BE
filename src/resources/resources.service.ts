import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { type Model, Types } from 'mongoose';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Role } from '../enums/role.enum.js';
import { StorageService } from '../storage/storage.service.js';
import {
  Student,
  type StudentDocument,
} from '../students/schemas/student.schema.js';
import {
  Teacher,
  type TeacherDocument,
} from '../teachers/schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';
import type { CreateResourceDto } from './dto/create-resource.dto.js';
import type { CreateSubmissionDto } from './dto/create-submission.dto.js';
import type { QueryResourceDto } from './dto/query-resource.dto.js';
import type { UpdateResourceDto } from './dto/update-resource.dto.js';
import {
  AssignmentSubmission,
  type AssignmentSubmissionDocument,
  type SubmissionType,
} from './schemas/assignment-submission.schema.js';
import {
  LearningResource,
  type LearningResourceDocument,
  type ResourceCategory,
  type ResourceKind,
} from './schemas/learning-resource.schema.js';

export interface SubmissionView {
  id: string;
  assignmentId: string;
  moduleId: string;
  batch: string;
  studentId: string;
  studentName: string;
  submissionType: SubmissionType;
  submissionUrl: string;
  storageKey: string;
  fileName: string;
  submittedAt: Date;
  late: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

export interface LearningResourceView {
  id: string;
  category: ResourceCategory;
  moduleId: string;
  batch: string;
  teacherId: string;
  title: string;
  description: string;
  kind: ResourceKind;
  url: string;
  storageKey: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  dueDate: string;
  allowLateSubmission: boolean;
  createdAt?: Date;
  updatedAt?: Date;
  submissionCount?: number;
  submission?: SubmissionView | null;
}

type ResourceLean = LearningResource & {
  _id: Types.ObjectId | string;
  createdAt?: Date;
  updatedAt?: Date;
};

type SubmissionLean = AssignmentSubmission & {
  _id: Types.ObjectId | string;
  createdAt?: Date;
  updatedAt?: Date;
};

@Injectable()
export class ResourcesService {
  private readonly logger = new Logger(ResourcesService.name);

  constructor(
    @InjectModel(LearningResource.name)
    private readonly resourceModel: Model<LearningResourceDocument>,
    @InjectModel(AssignmentSubmission.name)
    private readonly submissionModel: Model<AssignmentSubmissionDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @InjectModel(Teacher.name)
    private readonly teacherModel: Model<TeacherDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @Inject(StorageService)
    private readonly storageService: StorageService,
  ) {}

  async findAll(
    query: QueryResourceDto,
    user: AuthenticatedUser,
  ): Promise<LearningResourceView[]> {
    const filter: Record<string, unknown> = {};
    if (query.moduleId) filter.moduleId = query.moduleId;
    if (query.batch) filter.batch = query.batch;
    if (query.category) filter.category = query.category;

    const items = await this.resourceModel
      .find(filter)
      .sort({ createdAt: -1 })
      .lean<ResourceLean[]>()
      .exec();

    const assignmentIds = items
      .filter((item) => item.category === 'assignment')
      .map((item) => new Types.ObjectId(String(item._id)));

    const countMap = new Map<string, number>();
    const studentSubMap = new Map<string, SubmissionView>();

    if (assignmentIds.length > 0) {
      if (user.role === Role.STUDENT) {
        const { studentId } = await this.resolveStudentIdentity(user);
        const subs = await this.submissionModel
          .find({
            assignmentId: { $in: assignmentIds },
            studentId,
          })
          .lean<SubmissionLean[]>()
          .exec();

        for (const sub of subs) {
          const view = this.toSubmissionView(sub);
          studentSubMap.set(view.assignmentId, view);
        }
      } else {
        const counts = await this.submissionModel
          .aggregate<{ _id: Types.ObjectId; count: number }>([
            { $match: { assignmentId: { $in: assignmentIds } } },
            { $group: { _id: '$assignmentId', count: { $sum: 1 } } },
          ])
          .exec();

        for (const row of counts) {
          countMap.set(String(row._id), row.count);
        }
      }
    }

    return items.map((item) => {
      const id = String(item._id);
      const base = this.toResourceView(item);

      if (item.category === 'assignment') {
        if (user.role === Role.STUDENT) {
          base.submission = studentSubMap.get(id) ?? null;
        } else {
          base.submissionCount = countMap.get(id) ?? 0;
        }
      }

      return base;
    });
  }

  async create(
    dto: CreateResourceDto,
    user: AuthenticatedUser,
  ): Promise<LearningResourceView> {
    if (dto.category === 'assignment' && !dto.dueDate) {
      throw new BadRequestException(
        'Deadline (dueDate) is required for assignments.',
      );
    }

    const teacherId = await this.resolveTeacherId(user, dto.teacherId);
    const created = await this.resourceModel.create({
      category: dto.category,
      moduleId: dto.moduleId,
      batch: dto.batch,
      teacherId,
      title: dto.title.trim(),
      description: (dto.description ?? '').trim(),
      kind: dto.kind ?? 'file',
      url: dto.url ?? '',
      storageKey: dto.storageKey ?? '',
      fileName: dto.fileName ?? '',
      mimeType: dto.mimeType ?? '',
      sizeBytes: dto.sizeBytes ?? 0,
      dueDate: dto.category === 'assignment' ? (dto.dueDate ?? '') : '',
      allowLateSubmission:
        dto.category === 'assignment' ? (dto.allowLateSubmission ?? true) : true,
    });

    const plain =
      typeof (created as { toObject?: () => ResourceLean }).toObject === 'function'
        ? (created as { toObject: () => ResourceLean }).toObject()
        : (created as unknown as ResourceLean);

    return this.toResourceView(plain);
  }

  async update(
    id: string,
    dto: UpdateResourceDto,
    user: AuthenticatedUser,
  ): Promise<LearningResourceView> {
    this.assertValidObjectId(id);

    const existing = await this.resourceModel
      .findById(id)
      .exec();

    if (!existing) {
      throw new NotFoundException('Resource not found.');
    }

    await this.assertResourceOwnerOrAdmin(existing, user);

    const nextCategory = dto.category ?? existing.category;
    const nextDueDate = dto.dueDate !== undefined ? dto.dueDate : existing.dueDate;
    if (nextCategory === 'assignment' && !nextDueDate) {
      throw new BadRequestException(
        'Deadline (dueDate) is required for assignments.',
      );
    }

    if (
      dto.storageKey !== undefined &&
      existing.storageKey &&
      dto.storageKey !== existing.storageKey
    ) {
      await this.safeDeleteR2File(existing.storageKey);
    }

    if (dto.category !== undefined) existing.category = dto.category;
    if (dto.title !== undefined) existing.title = dto.title.trim();
    if (dto.description !== undefined) existing.description = dto.description.trim();
    if (dto.kind !== undefined) existing.kind = dto.kind;
    if (dto.url !== undefined) existing.url = dto.url;
    if (dto.storageKey !== undefined) existing.storageKey = dto.storageKey;
    if (dto.fileName !== undefined) existing.fileName = dto.fileName;
    if (dto.mimeType !== undefined) existing.mimeType = dto.mimeType;
    if (dto.sizeBytes !== undefined) existing.sizeBytes = dto.sizeBytes;
    if (dto.dueDate !== undefined) existing.dueDate = dto.dueDate;
    if (dto.allowLateSubmission !== undefined) {
      existing.allowLateSubmission = dto.allowLateSubmission;
    }

    if (existing.category === 'material') {
      existing.dueDate = '';
    }

    await existing.save();

    const plain = existing.toObject() as unknown as ResourceLean;
    return this.toResourceView(plain);
  }

  async remove(
    id: string,
    user: AuthenticatedUser,
  ): Promise<{ deleted: true; id: string }> {
    this.assertValidObjectId(id);

    const existing = await this.resourceModel.findById(id).exec();
    if (!existing) {
      throw new NotFoundException('Resource not found.');
    }

    await this.assertResourceOwnerOrAdmin(existing, user);

    const subs = await this.submissionModel
      .find({ assignmentId: existing._id })
      .select('storageKey')
      .lean<Array<Pick<AssignmentSubmission, 'storageKey'>>>()
      .exec();

    const keysToDelete = [
      existing.storageKey,
      ...subs.map((s) => s.storageKey),
    ].filter((key): key is string => Boolean(key));

    if (keysToDelete.length > 0) {
      await Promise.allSettled(
        keysToDelete.map((key) => this.safeDeleteR2File(key)),
      );
    }

    await this.submissionModel.deleteMany({ assignmentId: existing._id }).exec();
    await existing.deleteOne();

    return { deleted: true, id: String(existing._id) };
  }

  async getSubmissions(id: string): Promise<SubmissionView[]> {
    this.assertValidObjectId(id);

    const resource = await this.resourceModel
      .findById(id)
      .select('_id category')
      .lean<Pick<ResourceLean, '_id' | 'category'>>()
      .exec();

    if (!resource) {
      throw new NotFoundException('Resource not found.');
    }

    const subs = await this.submissionModel
      .find({ assignmentId: new Types.ObjectId(id) })
      .sort({ submittedAt: -1 })
      .lean<SubmissionLean[]>()
      .exec();

    return subs.map((s) => this.toSubmissionView(s));
  }

  async submitAssignment(
    id: string,
    dto: CreateSubmissionDto,
    user: AuthenticatedUser,
    now = new Date(),
  ): Promise<SubmissionView> {
    this.assertValidObjectId(id);

    const assignment = await this.resourceModel
      .findById(id)
      .lean<ResourceLean>()
      .exec();

    if (!assignment || assignment.category !== 'assignment') {
      throw new NotFoundException('Assignment not found.');
    }

    const dueTime = assignment.dueDate ? new Date(assignment.dueDate) : null;
    const isLate =
      dueTime && !Number.isNaN(dueTime.getTime()) ? now > dueTime : false;

    if (isLate && !assignment.allowLateSubmission) {
      throw new BadRequestException(
        'Deadline has passed. Late submissions are closed.',
      );
    }

    const { studentId, studentName } = await this.resolveStudentIdentity(
      user,
      dto.studentId,
      dto.studentName,
    );

    const assignmentObjectId = new Types.ObjectId(String(assignment._id));
    const existingSub = await this.submissionModel
      .findOne({ assignmentId: assignmentObjectId, studentId })
      .select('storageKey')
      .lean<Pick<AssignmentSubmission, 'storageKey'>>()
      .exec();

    const nextStorageKey = dto.storageKey ?? '';
    if (
      existingSub?.storageKey &&
      existingSub.storageKey !== nextStorageKey
    ) {
      await this.safeDeleteR2File(existingSub.storageKey);
    }

    const sub = await this.submissionModel
      .findOneAndUpdate(
        { assignmentId: assignmentObjectId, studentId },
        {
          assignmentId: assignmentObjectId,
          moduleId: assignment.moduleId,
          batch: assignment.batch,
          studentId,
          studentName,
          submissionType: dto.submissionType,
          submissionUrl: dto.submissionUrl,
          storageKey: nextStorageKey,
          fileName: dto.fileName ?? '',
          submittedAt: now,
          late: isLate,
        },
        { upsert: true, returnDocument: 'after' },
      )
      .lean<SubmissionLean>()
      .exec();

    if (!sub) {
      throw new NotFoundException('Failed to save assignment submission.');
    }

    return this.toSubmissionView(sub);
  }

  private assertValidObjectId(id: string): void {
    if (!Types.ObjectId.isValid(id)) {
      throw new NotFoundException('Resource not found.');
    }
  }

  private async assertResourceOwnerOrAdmin(
    resource: Pick<LearningResource, 'teacherId'>,
    user: AuthenticatedUser,
  ): Promise<void> {
    if (user.role === Role.ADMIN || user.role === Role.SUPER_ADMIN) {
      return;
    }

    const resolvedTeacherId = await this.resolveTeacherId(user);
    if (
      resource.teacherId !== resolvedTeacherId &&
      resource.teacherId !== user.sub
    ) {
      throw new ForbiddenException(
        'You do not have permission to modify this resource.',
      );
    }
  }

  private async resolveTeacherId(
    user: AuthenticatedUser,
    bodyTeacherId?: string,
  ): Promise<string> {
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

    return bodyTeacherId?.trim() || user.sub;
  }

  private async resolveStudentIdentity(
    user: AuthenticatedUser,
    bodyStudentId?: string,
    bodyStudentName?: string,
  ): Promise<{ studentId: string; studentName: string }> {
    const userDoc = await this.userModel
      .findOne({ id: user.sub })
      .select('id studentId fullName email')
      .lean<Pick<User, 'id' | 'studentId' | 'fullName' | 'email'>>()
      .exec();

    let studentId = userDoc?.studentId ?? '';
    let studentName = userDoc?.fullName || user.fullName || bodyStudentName || '';

    const lookupEmail = (userDoc?.email || user.email || '').trim().toLowerCase();
    if (!studentId && lookupEmail) {
      const studentDoc = await this.studentModel
        .findOne({ email: lookupEmail })
        .select('id fullName')
        .lean<Pick<Student, 'id' | 'fullName'>>()
        .exec();
      if (studentDoc) {
        studentId = studentDoc.id;
        studentName = studentDoc.fullName || studentName;
      }
    }

    return {
      studentId: studentId || bodyStudentId?.trim() || user.sub,
      studentName,
    };
  }

  private async safeDeleteR2File(storageKey: string): Promise<void> {
    if (!storageKey) return;
    try {
      await this.storageService.deleteFile(storageKey);
    } catch (err) {
      this.logger.warn(
        `Failed to cleanup R2 file "${storageKey}": ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private toResourceView(item: ResourceLean): LearningResourceView {
    return {
      id: String(item._id),
      category: item.category,
      moduleId: item.moduleId,
      batch: item.batch,
      teacherId: item.teacherId,
      title: item.title,
      description: item.description ?? '',
      kind: item.kind ?? 'file',
      url: item.url ?? '',
      storageKey: item.storageKey ?? '',
      fileName: item.fileName ?? '',
      mimeType: item.mimeType ?? '',
      sizeBytes: item.sizeBytes ?? 0,
      dueDate: item.dueDate ?? '',
      allowLateSubmission: item.allowLateSubmission ?? true,
      ...(item.createdAt !== undefined ? { createdAt: item.createdAt } : {}),
      ...(item.updatedAt !== undefined ? { updatedAt: item.updatedAt } : {}),
    };
  }

  private toSubmissionView(sub: SubmissionLean): SubmissionView {
    return {
      id: String(sub._id),
      assignmentId: String(sub.assignmentId),
      moduleId: sub.moduleId,
      batch: sub.batch,
      studentId: sub.studentId,
      studentName: sub.studentName ?? '',
      submissionType: sub.submissionType,
      submissionUrl: sub.submissionUrl,
      storageKey: sub.storageKey ?? '',
      fileName: sub.fileName ?? '',
      submittedAt: sub.submittedAt,
      late: Boolean(sub.late),
      ...(sub.createdAt !== undefined ? { createdAt: sub.createdAt } : {}),
      ...(sub.updatedAt !== undefined ? { updatedAt: sub.updatedAt } : {}),
    };
  }
}
