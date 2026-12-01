import {
  BadRequestException,
  ForbiddenException,
  NotFoundException,
} from '@nestjs/common';
import { Types } from 'mongoose';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../enums/role.enum.js';
import { ResourcesService } from './resources.service.js';

function createLeanChain<T>(value: T) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(value),
  };
}

describe('ResourcesService', () => {
  let service: ResourcesService;
  let resourceModel: {
    find: ReturnType<typeof vi.fn>;
    findById: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
  };
  let submissionModel: {
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    findOneAndUpdate: ReturnType<typeof vi.fn>;
    aggregate: ReturnType<typeof vi.fn>;
    deleteMany: ReturnType<typeof vi.fn>;
  };
  let userModel: { findOne: ReturnType<typeof vi.fn> };
  let teacherModel: { findOne: ReturnType<typeof vi.fn> };
  let studentModel: { findOne: ReturnType<typeof vi.fn> };
  let storageService: { deleteFile: ReturnType<typeof vi.fn> };

  const teacherUser = {
    sub: 'USR-TCH-1',
    email: 'kaja@eduflow.lk',
    fullName: 'Kajaluxmy',
    role: Role.TEACHER,
  };

  const adminUser = {
    sub: 'USR-ADM-1',
    email: 'admin@gmail.com',
    fullName: 'Admin',
    role: Role.ADMIN,
  };

  const studentUser = {
    sub: 'USR-STU-1',
    email: 'nimal@mail.lk',
    fullName: 'Nimal',
    role: Role.STUDENT,
  };

  const assignmentObjId = new Types.ObjectId('660000000000000000000001');
  const materialObjId = new Types.ObjectId('660000000000000000000002');
  const submissionObjId = new Types.ObjectId('660000000000000000000003');

  beforeEach(() => {
    resourceModel = {
      find: vi.fn(),
      findById: vi.fn(),
      create: vi.fn(),
    };
    submissionModel = {
      find: vi.fn(),
      findOne: vi.fn().mockReturnValue(createLeanChain(null)),
      findOneAndUpdate: vi.fn(),
      aggregate: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue([]) }),
      deleteMany: vi
        .fn()
        .mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 0 }) }),
    };
    userModel = {
      findOne: vi.fn().mockImplementation(({ id }: { id: string }) => {
        if (id === teacherUser.sub) {
          return createLeanChain({ id, teacherId: 'TCH-001', email: teacherUser.email });
        }
        if (id === studentUser.sub) {
          return createLeanChain({
            id,
            studentId: 'STU-2026-001',
            fullName: 'Nimal Perera',
            email: studentUser.email,
          });
        }
        return createLeanChain(null);
      }),
    };
    teacherModel = {
      findOne: vi.fn().mockReturnValue(createLeanChain({ id: 'TCH-001' })),
    };
    studentModel = {
      findOne: vi.fn().mockReturnValue(
        createLeanChain({ id: 'STU-2026-001', fullName: 'Nimal Perera' }),
      ),
    };
    storageService = {
      deleteFile: vi.fn().mockResolvedValue(true),
    };

    service = new ResourcesService(
      resourceModel as never,
      submissionModel as never,
      userModel as never,
      teacherModel as never,
      studentModel as never,
      storageService as never,
    );
  });

  describe('findAll', () => {
    const sampleDocs = [
      {
        _id: assignmentObjId,
        category: 'assignment',
        moduleId: 'MOD-001',
        batch: '2026-A Morning',
        teacherId: 'TCH-001',
        title: 'Assignment 1',
        description: 'Solve Q1-Q5',
        kind: 'file',
        url: 'https://r2.dev/a1.pdf',
        storageKey: 'resources/a1.pdf',
        fileName: 'a1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 1024,
        dueDate: '2026-12-15T23:59',
        allowLateSubmission: true,
      },
      {
        _id: materialObjId,
        category: 'material',
        moduleId: 'MOD-001',
        batch: '2026-A Morning',
        teacherId: 'TCH-001',
        title: 'Lecture Notes 1',
        description: '',
        kind: 'file',
        url: 'https://r2.dev/m1.pdf',
        storageKey: 'resources/m1.pdf',
        fileName: 'm1.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 2048,
        dueDate: '',
        allowLateSubmission: true,
      },
    ];

    it('attaches submissionCount for teacher/admin on assignments', async () => {
      resourceModel.find.mockReturnValue(createLeanChain(sampleDocs));
      submissionModel.aggregate.mockReturnValue({
        exec: vi.fn().mockResolvedValue([{ _id: assignmentObjId, count: 4 }]),
      });

      const items = await service.findAll({ moduleId: 'MOD-001' }, teacherUser);

      expect(items).toHaveLength(2);
      expect(items[0].id).toBe(String(assignmentObjId));
      expect(items[0].submissionCount).toBe(4);
      expect(items[0].submission).toBeUndefined();
      expect(items[1].submissionCount).toBeUndefined();
    });

    it('attaches logged-in student submission on assignments', async () => {
      resourceModel.find.mockReturnValue(createLeanChain(sampleDocs));
      submissionModel.find.mockReturnValue(
        createLeanChain([
          {
            _id: submissionObjId,
            assignmentId: assignmentObjId,
            moduleId: 'MOD-001',
            batch: '2026-A Morning',
            studentId: 'STU-2026-001',
            studentName: 'Nimal Perera',
            submissionType: 'file',
            submissionUrl: 'https://r2.dev/sub.pdf',
            storageKey: 'submissions/sub.pdf',
            fileName: 'sub.pdf',
            submittedAt: new Date('2026-12-01T10:00:00Z'),
            late: false,
          },
        ]),
      );

      const items = await service.findAll({ moduleId: 'MOD-001' }, studentUser);

      expect(items[0].submission?.id).toBe(String(submissionObjId));
      expect(items[0].submission?.studentId).toBe('STU-2026-001');
      expect(items[0].submissionCount).toBeUndefined();
    });
  });

  describe('create', () => {
    it('throws BadRequestException if assignment is missing dueDate', async () => {
      await expect(
        service.create(
          {
            category: 'assignment',
            moduleId: 'MOD-001',
            batch: '2026-A Morning',
            title: 'Homework 1',
            description: '',
            kind: 'file',
            url: '',
            storageKey: '',
            fileName: '',
            mimeType: '',
            sizeBytes: 0,
            dueDate: '',
            allowLateSubmission: true,
          },
          teacherUser,
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('creates a study material using resolved teacherId', async () => {
      resourceModel.create.mockImplementation(async (doc) => ({
        ...doc,
        _id: materialObjId,
      }));

      const created = await service.create(
        {
          category: 'material',
          moduleId: 'MOD-001',
          batch: '2026-A Morning',
          title: 'Week 1 Slides',
          description: 'Intro',
          kind: 'file',
          url: 'https://r2.dev/slides.pdf',
          storageKey: 'resources/slides.pdf',
          fileName: 'slides.pdf',
          mimeType: 'application/pdf',
          sizeBytes: 512,
          dueDate: '2026-12-10T10:00',
          allowLateSubmission: true,
        },
        teacherUser,
      );

      expect(created.id).toBe(String(materialObjId));
      expect(created.teacherId).toBe('TCH-001');
      expect(created.dueDate).toBe('');
    });
  });

  describe('update', () => {
    it('throws ForbiddenException when a different teacher tries to update', async () => {
      resourceModel.findById.mockReturnValue({
        exec: vi.fn().mockResolvedValue({
          _id: materialObjId,
          category: 'material',
          teacherId: 'TCH-999',
        }),
      });

      await expect(
        service.update(
          String(materialObjId),
          { title: 'Updated Title' },
          teacherUser,
        ),
      ).rejects.toThrow(ForbiddenException);
    });

    it('deletes old R2 storageKey when storageKey is replaced', async () => {
      const save = vi.fn().mockResolvedValue(undefined);
      const doc = {
        _id: materialObjId,
        category: 'material',
        moduleId: 'MOD-001',
        batch: '2026-A Morning',
        teacherId: 'TCH-001',
        title: 'Old Title',
        description: '',
        kind: 'file',
        url: 'https://r2.dev/old.pdf',
        storageKey: 'resources/old.pdf',
        fileName: 'old.pdf',
        mimeType: 'application/pdf',
        sizeBytes: 100,
        dueDate: '',
        allowLateSubmission: true,
        save,
        toObject() {
          return this;
        },
      };
      resourceModel.findById.mockReturnValue({ exec: vi.fn().mockResolvedValue(doc) });

      const updated = await service.update(
        String(materialObjId),
        {
          storageKey: 'resources/new.pdf',
          url: 'https://r2.dev/new.pdf',
          fileName: 'new.pdf',
        },
        adminUser,
      );

      expect(storageService.deleteFile).toHaveBeenCalledWith('resources/old.pdf');
      expect(save).toHaveBeenCalled();
      expect(updated.storageKey).toBe('resources/new.pdf');
    });
  });

  describe('remove', () => {
    it('deletes resource, related submissions, and all associated R2 files', async () => {
      const deleteOne = vi.fn().mockResolvedValue(undefined);
      resourceModel.findById.mockReturnValue({
        exec: vi.fn().mockResolvedValue({
          _id: assignmentObjId,
          teacherId: 'TCH-001',
          storageKey: 'resources/a1.pdf',
          deleteOne,
        }),
      });
      submissionModel.find.mockReturnValue(
        createLeanChain([
          { storageKey: 'submissions/s1.pdf' },
          { storageKey: '' },
        ]),
      );

      const res = await service.remove(String(assignmentObjId), teacherUser);

      expect(storageService.deleteFile).toHaveBeenCalledWith('resources/a1.pdf');
      expect(storageService.deleteFile).toHaveBeenCalledWith('submissions/s1.pdf');
      expect(submissionModel.deleteMany).toHaveBeenCalledWith({
        assignmentId: assignmentObjId,
      });
      expect(deleteOne).toHaveBeenCalled();
      expect(res).toEqual({ deleted: true, id: String(assignmentObjId) });
    });
  });

  describe('submitAssignment', () => {
    it('throws BadRequestException when deadline passed and allowLateSubmission is false', async () => {
      resourceModel.findById.mockReturnValue(
        createLeanChain({
          _id: assignmentObjId,
          category: 'assignment',
          moduleId: 'MOD-001',
          batch: '2026-A Morning',
          dueDate: '2026-11-30T23:59',
          allowLateSubmission: false,
        }),
      );

      await expect(
        service.submitAssignment(
          String(assignmentObjId),
          {
            submissionType: 'file',
            submissionUrl: 'https://r2.dev/late.pdf',
            storageKey: 'submissions/late.pdf',
            fileName: 'late.pdf',
          },
          studentUser,
          new Date('2026-12-01T10:00:00Z'),
        ),
      ).rejects.toThrow(BadRequestException);
    });

    it('upserts late submission when allowLateSubmission is true and deletes old R2 file', async () => {
      resourceModel.findById.mockReturnValue(
        createLeanChain({
          _id: assignmentObjId,
          category: 'assignment',
          moduleId: 'MOD-001',
          batch: '2026-A Morning',
          dueDate: '2026-11-30T23:59',
          allowLateSubmission: true,
        }),
      );
      submissionModel.findOne.mockReturnValue(
        createLeanChain({ storageKey: 'submissions/old-sub.pdf' }),
      );
      submissionModel.findOneAndUpdate.mockReturnValue(
        createLeanChain({
          _id: submissionObjId,
          assignmentId: assignmentObjId,
          moduleId: 'MOD-001',
          batch: '2026-A Morning',
          studentId: 'STU-2026-001',
          studentName: 'Nimal Perera',
          submissionType: 'file',
          submissionUrl: 'https://r2.dev/new-sub.pdf',
          storageKey: 'submissions/new-sub.pdf',
          fileName: 'new-sub.pdf',
          submittedAt: new Date('2026-12-01T10:00:00Z'),
          late: true,
        }),
      );

      const result = await service.submitAssignment(
        String(assignmentObjId),
        {
          submissionType: 'file',
          submissionUrl: 'https://r2.dev/new-sub.pdf',
          storageKey: 'submissions/new-sub.pdf',
          fileName: 'new-sub.pdf',
        },
        studentUser,
        new Date('2026-12-01T10:00:00Z'),
      );

      expect(storageService.deleteFile).toHaveBeenCalledWith(
        'submissions/old-sub.pdf',
      );
      expect(result.late).toBe(true);
      expect(result.studentId).toBe('STU-2026-001');
    });

    it('throws NotFoundException when id is invalid ObjectId', async () => {
      await expect(service.getSubmissions('not-an-object-id')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
