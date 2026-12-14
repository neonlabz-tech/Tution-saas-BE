import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
} from '@nestjs/common';
import { hash } from 'bcryptjs';
import { randomInt } from 'node:crypto';
import { InjectModel } from '@nestjs/mongoose';
import type { Model, PipelineStage } from 'mongoose';
import { MailService } from '../mail/mail.service.js';
import { PaginatedDto } from '../common/dto/paginated.dto.js';
import {
  buildFilterQuery,
  type GridFilterModel,
  type QuickFilterConfig,
} from '../common/utils/filter.util.js';
import { getPaginationParams } from '../common/utils/pagination.util.js';
import { SortDirection } from '../enums/sort-direction.enum.js';
import { ClassStatus, TeacherStatus } from '../enums/status.enum.js';
import { Role } from '../enums/role.enum.js';
import type { AuthenticatedUser } from '../decorators/current-user.decorator.js';
import {
  CourseModule,
  type CourseModuleDocument,
} from '../modules/schemas/module.schema.js';
import {
  OnlineClass,
  type OnlineClassDocument,
} from '../online-classes/schemas/online-class.schema.js';
import {
  Student,
  type StudentDocument,
} from '../students/schemas/student.schema.js';
import { CreateTeacherDto } from './dto/create-teacher.dto.js';
import { UpdateTeacherDto } from './dto/update-teacher.dto.js';
import { Teacher, type TeacherDocument } from './schemas/teacher.schema.js';
import { User, type UserDocument } from '../users/schemas/user.schema.js';

const UPCOMING_SCHEDULE_LIMIT = 20;
const ALLOWED_SORT_FIELDS = new Set([
  'createdAt',
  'updatedAt',
  'id',
  'fullName',
  'email',
  'joiningDate',
  'status',
  'specialization',
]);

export interface TeacherModuleSummary {
  id: string;
  code: string;
  name: string;
  studentCount: number;
}

export interface TeacherWorkload {
  modulesCount: number;
  studentsCount: number;
  hoursPerWeek?: number;
}

export interface TeacherListItem extends Teacher {
  assignedModules: TeacherModuleSummary[];
  workload: TeacherWorkload;
}

export interface TeachersMetrics {
  totalTeachers: number;
  activeTeachers: number;
  inactiveTeachers: number;
  weeklyTeachingHours?: number;
  teachersWithoutModules: number;
}

export interface TeacherProfileResponse extends TeacherListItem {
  upcomingSchedule: OnlineClass[];
}

export interface DeleteTeacherResponse {
  deleted: true;
  id: string;
  unassignedModulesCount: number;
  deletedClassesCount: number;
}

@Injectable()
export class TeachersService {
  constructor(
    @InjectModel(Teacher.name)
    private readonly teacherModel: Model<TeacherDocument>,
    @InjectModel(CourseModule.name)
    private readonly moduleModel: Model<CourseModuleDocument>,
    @InjectModel(Student.name)
    private readonly studentModel: Model<StudentDocument>,
    @InjectModel(OnlineClass.name)
    private readonly onlineClassModel: Model<OnlineClassDocument>,
    @InjectModel(User.name)
    private readonly userModel: Model<UserDocument>,
    @Optional()
    @Inject(MailService)
    private readonly mailService?: MailService,
  ) {}

  async getAllTeachers(
    limit?: number,
    page?: number,
    sortField: string = 'createdAt',
    sortDirection: SortDirection = SortDirection.Descending,
    filterModel?: GridFilterModel | string,
    status?: TeacherStatus | 'all',
    moduleId?: string,
    batch?: string,
    q?: string,
  ): Promise<PaginatedDto<TeacherListItem, TeachersMetrics>> {
    const {
      limit: validatedLimit,
      page: validatedPage,
      skip,
    } = getPaginationParams(limit, page);

    const teacherQuickFilterConfig: QuickFilterConfig = {
      fields: [
        { field: 'id', type: 'string' },
        { field: 'fullName', type: 'string' },
        { field: 'specialization', type: 'string' },
        { field: 'email', type: 'string' },
      ],
    };

    const effectiveFilterModel =
      !filterModel && q?.trim()
        ? { quickFilterValues: [q.trim()] }
        : filterModel;

    let filterQuery = buildFilterQuery(
      effectiveFilterModel,
      teacherQuickFilterConfig,
    );

    if (status && status !== 'all') {
      filterQuery.status = status;
    }

    if (batch && batch !== 'all') {
      filterQuery.batches = batch;
    }

    if (moduleId && moduleId !== 'all') {
      const targetModule = await this.moduleModel
        .findOne({ id: moduleId }, { teacherId: 1 })
        .lean<Pick<CourseModule, 'teacherId'>>()
        .exec();

      const targetTeacherFilter = targetModule
        ? { id: targetModule.teacherId ?? '__NO_MATCH__' }
        : { moduleIds: moduleId };
      filterQuery =
        Object.keys(filterQuery).length > 0
          ? { $and: [filterQuery, targetTeacherFilter] }
          : targetTeacherFilter;
    }

    const safeSortField = ALLOWED_SORT_FIELDS.has(sortField)
      ? sortField
      : 'createdAt';
    const sortOptions: Record<string, 1 | -1> = {
      [safeSortField]: sortDirection === SortDirection.Ascending ? 1 : -1,
    };

    const aggregationPipeline: PipelineStage[] = [
      { $match: filterQuery },
      { $sort: sortOptions },
      { $skip: skip },
      { $limit: validatedLimit },
      {
        $lookup: {
          from: 'modules',
          let: { teacherId: '$id', tModIds: { $ifNull: ['$moduleIds', []] } },
          pipeline: [
            {
              $match: {
                $expr: {
                  $or: [
                    { $eq: ['$teacherId', '$$teacherId'] },
                    { $in: ['$id', '$$tModIds'] },
                  ],
                },
              },
            },
          ],
          as: 'assignedModulesRaw',
        },
      },
      {
        $lookup: {
          from: 'students',
          let: { modIds: '$assignedModulesRaw.id' },
          pipeline: [
            {
              $match: {
                $expr: {
                  $gt: [
                    {
                      $size: {
                        $setIntersection: ['$moduleIds', '$$modIds'],
                      },
                    },
                    0,
                  ],
                },
              },
            },
            { $project: { _id: 0, id: 1, moduleIds: 1 } },
          ],
          as: 'enrolledStudents',
        },
      },
      {
        $addFields: {
          assignedModules: {
            $map: {
              input: '$assignedModulesRaw',
              as: 'mod',
              in: {
                id: '$$mod.id',
                code: '$$mod.code',
                name: '$$mod.name',
                studentCount: {
                  $size: {
                    $filter: {
                      input: '$enrolledStudents',
                      as: 'stu',
                      cond: { $in: ['$$mod.id', '$$stu.moduleIds'] },
                    },
                  },
                },
              },
            },
          },
          workload: {
            modulesCount: { $size: '$assignedModulesRaw' },
            studentsCount: { $size: '$enrolledStudents' },
          },
        },
      },
      {
        $project: {
          _id: 0,
          id: 1,
          fullName: 1,
          email: 1,
          phone: 1,
          qualification: 1,
          specialization: 1,
          batches: 1,
          moduleIds: { $ifNull: ['$moduleIds', []] },
          joiningDate: 1,
          status: 1,
          createdAt: 1,
          updatedAt: 1,
          assignedModules: 1,
          workload: 1,
        },
      },
    ];

    const metricsPipeline: PipelineStage[] = [
      {
        $lookup: {
          from: 'modules',
          localField: 'id',
          foreignField: 'teacherId',
          as: 'mods',
        },
      },
      {
        $addFields: {
          effectiveModuleCount: {
            $cond: [
              { $gt: [{ $size: '$mods' }, 0] },
              { $size: '$mods' },
              { $size: { $ifNull: ['$moduleIds', []] } },
            ],
          },
        },
      },
      {
        $group: {
          _id: null,
          totalTeachers: { $sum: 1 },
          activeTeachers: {
            $sum: {
              $cond: [{ $eq: ['$status', TeacherStatus.ACTIVE] }, 1, 0],
            },
          },
          inactiveTeachers: {
            $sum: {
              $cond: [{ $eq: ['$status', TeacherStatus.INACTIVE] }, 1, 0],
            },
          },
          totalAssignedModules: { $sum: '$effectiveModuleCount' },
          teachersWithoutModules: {
            $sum: {
              $cond: [{ $eq: ['$effectiveModuleCount', 0] }, 1, 0],
            },
          },
        },
      },
    ];

    const [teachers, total, metricsRows] = await Promise.all([
      this.teacherModel
        .aggregate<TeacherListItem>(aggregationPipeline)
        .exec(),
      this.teacherModel.countDocuments(filterQuery).exec(),
      this.teacherModel
        .aggregate<{
          totalTeachers: number;
          activeTeachers: number;
          inactiveTeachers: number;
          totalAssignedModules: number;
          teachersWithoutModules: number;
        }>(metricsPipeline)
        .exec(),
    ]);

    const summary = metricsRows[0] ?? {
      totalTeachers: 0,
      activeTeachers: 0,
      inactiveTeachers: 0,
      totalAssignedModules: 0,
      teachersWithoutModules: 0,
    };

    const metrics: TeachersMetrics = {
      totalTeachers: summary.totalTeachers,
      activeTeachers: summary.activeTeachers,
      inactiveTeachers: summary.inactiveTeachers,
      teachersWithoutModules: summary.teachersWithoutModules,
    };

    return new PaginatedDto(
      validatedPage,
      validatedLimit,
      total,
      teachers,
      metrics,
    );
  }

  async findOne(id: string): Promise<TeacherProfileResponse> {
    const teacher = await this.teacherModel
      .findOne({ id })
      .lean<Teacher>()
      .exec();
    if (!teacher) {
      throw new NotFoundException(`Teacher with ID "${id}" not found`);
    }
    return this.buildTeacherProfile(teacher);
  }

  async findMe(user: AuthenticatedUser): Promise<TeacherProfileResponse> {
    let linkedTeacherId: string | null = null;
    if (typeof this.userModel?.findOne === 'function' && user?.sub) {
      const userDoc = await this.userModel
        .findOne({ id: user.sub })
        .lean<Pick<User, 'teacherId' | 'email'>>()
        .exec();
      linkedTeacherId = userDoc?.teacherId ?? null;
    }

    const email = user?.email?.trim().toLowerCase();
    const teacher =
      (linkedTeacherId
        ? await this.teacherModel.findOne({ id: linkedTeacherId }).lean<Teacher>().exec()
        : null) ??
      (email
        ? await this.teacherModel.findOne({ email }).lean<Teacher>().exec()
        : null);

    if (!teacher) {
      throw new NotFoundException('Teacher profile not found for your account');
    }
    return this.buildTeacherProfile(teacher);
  }

  async create(dto: CreateTeacherDto): Promise<TeacherProfileResponse> {
    const normalizedEmail = dto.email.trim().toLowerCase();

    // Cross-role unique email validation: check teachers, students, and users
    const [existingEmail, existingStudent, existingUser] = await Promise.all([
      this.teacherModel
        .findOne({ email: normalizedEmail })
        .lean<Teacher>()
        .exec(),
      this.studentModel?.findOne
        ? this.studentModel.findOne({ email: normalizedEmail }).lean()
        : null,
      this.userModel?.findOne
        ? this.userModel.findOne({ email: normalizedEmail }).lean<User>().exec()
        : null,
    ]);

    if (existingEmail) {
      throw new ConflictException(
        `A teacher with email "${normalizedEmail}" already exists`,
      );
    }
    if (existingStudent) {
      throw new ConflictException(
        `Email "${normalizedEmail}" is already registered to a student (${existingStudent.fullName}). Email must be unique across all roles.`,
      );
    }
    if (existingUser) {
      throw new ConflictException(
        `Email "${normalizedEmail}" is already in use by another account (${existingUser.role}). Email must be unique across all roles.`,
      );
    }

    const trimmedPhone = dto.phone.trim();
    const existingPhone = await this.teacherModel
      .findOne({ phone: trimmedPhone })
      .lean<Teacher>()
      .exec();
    if (existingPhone) {
      throw new ConflictException(
        `A teacher with phone number "${trimmedPhone}" already exists`,
      );
    }

    const moduleIds = [...new Set(dto.moduleIds ?? [])];
    await this.validateModuleIds(moduleIds);

    const id = await this.generateNextTeacherId();
    const rawPassword =
      dto.password?.trim() || `Tch@${randomInt(100000, 999999)}`;
    const hashedPassword = await hash(rawPassword, 10);
    const effectiveStatus = dto.status ?? TeacherStatus.ACTIVE;
    const createdDoc = await this.teacherModel.create({
      id,
      fullName: dto.fullName.trim(),
      email: normalizedEmail,
      phone: dto.phone.trim(),
      qualification: (dto.qualification ?? '').trim(),
      specialization: (dto.specialization ?? '').trim(),
      batches: dto.batches ?? [],
      moduleIds,
      joiningDate: dto.joiningDate,
      status: effectiveStatus,
      password: hashedPassword,
      role: Role.TEACHER,
    });

    if (moduleIds.length > 0) {
      await Promise.all([
        this.teacherModel
          .updateMany(
            { id: { $ne: createdDoc.id }, moduleIds: { $in: moduleIds } },
            { $pull: { moduleIds: { $in: moduleIds } } },
          )
          .exec(),
        this.moduleModel
          .updateMany(
            { id: { $in: moduleIds } },
            { $set: { teacherId: createdDoc.id } },
          )
          .exec(),
      ]);
    }

    const teacher: Teacher =
      typeof createdDoc.toObject === 'function'
        ? (createdDoc.toObject() as Teacher)
        : (createdDoc as unknown as Teacher);

    // Create User account for teacher login
    if (this.userModel && typeof this.userModel.find === 'function') {
      const existingUsers =
        (await this.userModel
          .find({ id: /^USR-\d+$/ }, { id: 1 })
          .lean<Pick<User, 'id'>[]>()
          .exec()) ?? [];
      const maxUserId = existingUsers.reduce((mx, u) => {
        const num = Number(u.id.split('-')[1]) || 0;
        return Math.max(mx, num);
      }, 0);
      const userId = `USR-${String(maxUserId + 1).padStart(3, '0')}`;
      await this.userModel.create({
        id: userId,
        fullName: dto.fullName.trim(),
        email: normalizedEmail,
        passwordHash: hashedPassword,
        role: Role.TEACHER,
        isActive: effectiveStatus === TeacherStatus.ACTIVE,
        mustChangePassword: true,
        lastLoginAt: null,
        teacherId: createdDoc.id,
      });
    }

    void this.mailService
      ?.sendTeacherRegistrationEmail({
        to: normalizedEmail,
        fullName: dto.fullName.trim(),
        teacherId: createdDoc.id,
        temporaryPassword: rawPassword,
      })
      .catch(() => {});

    return this.buildTeacherProfile(teacher);
  }

  async update(
    id: string,
    dto: UpdateTeacherDto,
  ): Promise<TeacherProfileResponse> {
    const existing = await this.teacherModel
      .findOne({ id })
      .lean<Teacher>()
      .exec();
    if (!existing) {
      throw new NotFoundException(`Teacher with ID "${id}" not found`);
    }

    let normalizedEmail: string | undefined;
    if (dto.email !== undefined) {
      normalizedEmail = dto.email.trim().toLowerCase();
      if (normalizedEmail !== existing.email) {
        const [emailOwner, existingStudent, duplicateUser] = await Promise.all([
          this.teacherModel
            .findOne({ email: normalizedEmail, id: { $ne: id } })
            .lean<Teacher>()
            .exec(),
          this.studentModel?.findOne
            ? this.studentModel.findOne({ email: normalizedEmail }).lean()
            : null,
          this.userModel?.findOne
            ? this.userModel
                .findOne({ email: normalizedEmail, teacherId: { $ne: id } })
                .lean<User>()
                .exec()
            : null,
        ]);

        if (emailOwner) {
          throw new ConflictException(
            `A teacher with email "${normalizedEmail}" already exists`,
          );
        }
        if (existingStudent) {
          throw new ConflictException(
            `Email "${normalizedEmail}" is already registered to a student (${existingStudent.fullName}). Email must be unique across all roles.`,
          );
        }
        if (duplicateUser) {
          throw new ConflictException(
            `Email "${normalizedEmail}" is already in use by another account (${duplicateUser.role}). Email must be unique across all roles.`,
          );
        }
      }
    }

    let trimmedPhone: string | undefined;
    if (dto.phone !== undefined) {
      trimmedPhone = dto.phone.trim();
      if (trimmedPhone !== existing.phone) {
        const phoneOwner = await this.teacherModel
          .findOne({ phone: trimmedPhone, id: { $ne: id } })
          .lean<Teacher>()
          .exec();
        if (phoneOwner) {
          throw new ConflictException(
            `A teacher with phone number "${trimmedPhone}" already exists`,
          );
        }
      }
    }

    const moduleIds =
      dto.moduleIds !== undefined ? [...new Set(dto.moduleIds)] : undefined;
    if (moduleIds !== undefined) {
      await this.validateModuleIds(moduleIds);
    }

    const updatePayload: Partial<Teacher> = {};
    if (dto.fullName !== undefined) updatePayload.fullName = dto.fullName.trim();
    if (normalizedEmail !== undefined) updatePayload.email = normalizedEmail;
    if (trimmedPhone !== undefined) updatePayload.phone = trimmedPhone;
    if (dto.qualification !== undefined)
      updatePayload.qualification = dto.qualification.trim();
    if (dto.specialization !== undefined)
      updatePayload.specialization = dto.specialization.trim();
    if (dto.batches !== undefined) updatePayload.batches = dto.batches;
    if (moduleIds !== undefined) updatePayload.moduleIds = moduleIds;
    if (dto.joiningDate !== undefined)
      updatePayload.joiningDate = dto.joiningDate;
    if (dto.status !== undefined) updatePayload.status = dto.status;
    if (dto.password !== undefined)
      (updatePayload as any).password = await hash(dto.password, 10);

    const updated =
      Object.keys(updatePayload).length > 0
        ? await this.teacherModel
            .findOneAndUpdate({ id }, { $set: updatePayload }, { new: true })
            .lean<Teacher>()
            .exec()
        : existing;

    if (!updated) {
      throw new NotFoundException(`Teacher with ID "${id}" not found`);
    }

    if (typeof this.userModel?.updateOne === 'function') {
      const userUpdate: Record<string, unknown> = {};
      if (dto.fullName !== undefined) userUpdate.fullName = dto.fullName.trim();
      if (normalizedEmail !== undefined) userUpdate.email = normalizedEmail;
      if (dto.status !== undefined) {
        userUpdate.isActive = dto.status === TeacherStatus.ACTIVE;
      }
      if ((updatePayload as { password?: string }).password !== undefined) {
        userUpdate.passwordHash = (updatePayload as { password?: string }).password;
      }
      if (Object.keys(userUpdate).length > 0) {
        await this.userModel
          .updateOne({ teacherId: id, role: Role.TEACHER }, { $set: userUpdate })
          .exec();
      }
    }

    if (moduleIds !== undefined) {
      await this.syncTeacherModules(id, moduleIds);
    }

    return this.buildTeacherProfile(updated);
  }

  async remove(id: string): Promise<DeleteTeacherResponse> {
    const existing = await this.teacherModel
      .findOne({ id })
      .lean<Teacher>()
      .exec();
    if (!existing) {
      throw new NotFoundException(`Teacher with ID "${id}" not found`);
    }

    const [moduleResult, classResult] = await Promise.all([
      this.moduleModel
        .updateMany({ teacherId: id }, { $set: { teacherId: null } })
        .exec(),
      this.onlineClassModel.deleteMany({ teacherId: id }).exec(),
    ]);

    await Promise.all([
      this.teacherModel.deleteOne({ id }).exec(),
      this.userModel?.deleteOne
        ? this.userModel.deleteOne({ teacherId: id, role: Role.TEACHER }).exec()
        : Promise.resolve(),
    ]);

    return {
      deleted: true,
      id,
      unassignedModulesCount: moduleResult.modifiedCount ?? 0,
      deletedClassesCount: classResult.deletedCount ?? 0,
    };
  }

  private async buildTeacherProfile(
    teacher: Teacher,
  ): Promise<TeacherProfileResponse> {
    const assignedRaw = await this.moduleModel
      .find({
        $or: [
          { teacherId: teacher.id },
          { id: { $in: teacher.moduleIds ?? [] } },
        ],
      })
      .lean<CourseModule[]>()
      .exec();

    const assignedModuleIds = assignedRaw.map((m) => m.id);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const todayPrefix = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
    const isInactive = teacher.status === TeacherStatus.INACTIVE;

    const [students, upcomingSchedule] = await Promise.all([
      assignedModuleIds.length > 0
        ? this.studentModel
            .find({ moduleIds: { $in: assignedModuleIds } }, { id: 1, moduleIds: 1 })
            .lean<Pick<Student, 'id' | 'moduleIds'>[]>()
            .exec()
        : Promise.resolve([]),
      !isInactive
        ? this.onlineClassModel
            .find({
              teacherId: teacher.id,
              status: { $ne: ClassStatus.CANCELLED },
              start: { $gte: todayPrefix },
            })
            .sort({ start: 1 })
            .limit(UPCOMING_SCHEDULE_LIMIT)
            .lean<OnlineClass[]>()
            .exec()
        : Promise.resolve([]),
    ]);

    const { assignedModules, workload } = this.computeWorkload(
      teacher.id,
      assignedRaw,
      students,
    );

    return {
      ...teacher,
      moduleIds: teacher.moduleIds ?? [],
      assignedModules,
      upcomingSchedule,
      workload: {
        ...workload,
        modulesCount:
          assignedModules.length > 0
            ? assignedModules.length
            : (teacher.moduleIds?.length ?? 0),
      },
    };
  }

  private computeWorkload(
    teacherId: string,
    modules: Pick<CourseModule, 'id' | 'code' | 'name' | 'teacherId'>[],
    students: Pick<Student, 'id' | 'moduleIds'>[],
  ): { assignedModules: TeacherModuleSummary[]; workload: TeacherWorkload } {
    const mods = modules.filter((m) => m.teacherId === teacherId);
    const modIds = new Set(mods.map((m) => m.id));

    const uniqueStudents = new Set<string>();
    const moduleStudentCounts = new Map<string, number>();

    for (const student of students) {
      let enrolledInAny = false;
      for (const mid of student.moduleIds) {
        if (modIds.has(mid)) {
          enrolledInAny = true;
          moduleStudentCounts.set(mid, (moduleStudentCounts.get(mid) ?? 0) + 1);
        }
      }
      if (enrolledInAny) {
        uniqueStudents.add(student.id);
      }
    }

    const assignedModules: TeacherModuleSummary[] = mods.map((m) => ({
      id: m.id,
      code: m.code,
      name: m.name,
      studentCount: moduleStudentCounts.get(m.id) ?? 0,
    }));

    return {
      assignedModules,
      workload: {
        modulesCount: assignedModules.length,
        studentsCount: uniqueStudents.size,
      },
    };
  }

  private async validateModuleIds(moduleIds: string[]): Promise<void> {
    if (moduleIds.length === 0) return;

    const moduleCount = await this.moduleModel.estimatedDocumentCount().exec();
    if (moduleCount === 0) return;

    const found = await this.moduleModel
      .find({ id: { $in: moduleIds } }, { id: 1 })
      .lean<Pick<CourseModule, 'id'>[]>()
      .exec();
    const foundIds = new Set(found.map((m) => m.id));
    const missing = moduleIds.filter((id) => !foundIds.has(id));

    if (missing.length > 0) {
      throw new BadRequestException(
        `Invalid module IDs: ${missing.join(', ')}`,
      );
    }
  }

  private async syncTeacherModules(
    teacherId: string,
    moduleIds: string[],
  ): Promise<void> {
    const tasks: Promise<unknown>[] = [
      this.moduleModel
        .updateMany(
          { teacherId, id: { $nin: moduleIds } },
          { $set: { teacherId: null } },
        )
        .exec(),
    ];

    if (moduleIds.length > 0) {
      tasks.push(
        this.teacherModel
          .updateMany(
            { id: { $ne: teacherId }, moduleIds: { $in: moduleIds } },
            { $pull: { moduleIds: { $in: moduleIds } } },
          )
          .exec(),
        this.moduleModel
          .updateMany(
            { id: { $in: moduleIds } },
            { $set: { teacherId } },
          )
          .exec(),
      );
    }

    await Promise.all(tasks);
  }

  private async generateNextTeacherId(): Promise<string> {
    const existing = await this.teacherModel
      .find({ id: /^TCH-\d+$/ }, { id: 1 })
      .lean<Pick<Teacher, 'id'>[]>()
      .exec();

    const max = existing.reduce((mx, t) => {
      const num = Number(t.id.split('-')[1]) || 0;
      return Math.max(mx, num);
    }, 0);

    return `TCH-${String(max + 1).padStart(3, '0')}`;
  }
}
