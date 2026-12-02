import { NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ModuleStatus } from '../enums/status.enum.js';
import { ModulesService } from './modules.service.js';

function createChainableQuery<T>(result: T) {
  const query = {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    skip: vi.fn().mockReturnThis(),
    limit: vi.fn().mockReturnThis(),
    lean: vi.fn().mockResolvedValue(result),
  };
  return query;
}

describe('ModulesService', () => {
  let service: ModulesService;

  let moduleModel: {
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    exists: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    deleteOne: ReturnType<typeof vi.fn>;
  };

  let teacherModel: {
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    updateOne: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };

  let studentModel: {
    find: ReturnType<typeof vi.fn>;
    aggregate: ReturnType<typeof vi.fn>;
    updateMany: ReturnType<typeof vi.fn>;
  };

  let onlineClassModel: {
    deleteMany: ReturnType<typeof vi.fn>;
  };

  let attendanceModel: {
    deleteMany: ReturnType<typeof vi.fn>;
  };

  let mockSession: {
    withTransaction: ReturnType<typeof vi.fn>;
    endSession: ReturnType<typeof vi.fn>;
  };

  let connection: {
    startSession: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    mockSession = {
      withTransaction: vi.fn().mockImplementation(async (cb: () => Promise<void>) => {
        await cb();
      }),
      endSession: vi.fn().mockResolvedValue(undefined),
    };

    connection = {
      startSession: vi.fn().mockResolvedValue(mockSession),
    };

    moduleModel = {
      find: vi.fn(),
      findOne: vi.fn(),
      exists: vi.fn(),
      create: vi.fn(),
      deleteOne: vi.fn(),
    };

    teacherModel = {
      find: vi.fn(),
      findOne: vi.fn(),
      updateOne: vi.fn().mockResolvedValue({ acknowledged: true }),
      updateMany: vi.fn().mockResolvedValue({ acknowledged: true }),
    };

    studentModel = {
      find: vi.fn(),
      aggregate: vi.fn(),
      updateMany: vi.fn().mockResolvedValue({ acknowledged: true, modifiedCount: 0 }),
    };

    onlineClassModel = {
      deleteMany: vi.fn().mockResolvedValue({ acknowledged: true, deletedCount: 0 }),
    };

    attendanceModel = {
      deleteMany: vi.fn().mockResolvedValue({ acknowledged: true, deletedCount: 0 }),
    };

    service = new ModulesService(
      moduleModel as any,
      teacherModel as any,
      studentModel as any,
      onlineClassModel as any,
      attendanceModel as any,
      connection as any,
    );
  });

  describe('findAll', () => {
    it('returns empty array when no modules match', async () => {
      moduleModel.find.mockReturnValue(createChainableQuery([]));

      const result = await service.findAll({ q: 'NonExisting' });

      expect(result).toEqual([]);
      expect(teacherModel.find).not.toHaveBeenCalled();
      expect(studentModel.aggregate).not.toHaveBeenCalled();
    });

    it('applies query filters for q, status, teacherId, and batch', async () => {
      moduleModel.find.mockReturnValue(createChainableQuery([]));

      await service.findAll({
        q: 'math',
        status: ModuleStatus.ACTIVE,
        teacherId: 'TCH-001',
        batch: '2025-A Morning',
      });

      expect(moduleModel.find).toHaveBeenCalledWith(
        expect.objectContaining({
          status: ModuleStatus.ACTIVE,
          teacherId: 'TCH-001',
          batches: '2025-A Morning',
          $or: expect.any(Array),
        }),
      );
    });
  });

  describe('findOne', () => {
    it('throws NotFoundException when module does not exist', async () => {
      moduleModel.findOne.mockReturnValue(createChainableQuery(null));

      await expect(service.findOne('invalid_mod')).rejects.toThrow(
        NotFoundException,
      );
    });
  });

  describe('remove', () => {
    it('throws NotFoundException if module to delete does not exist', async () => {
      moduleModel.findOne.mockReturnValue(createChainableQuery(null));

      await expect(service.remove('mod_missing')).rejects.toThrow(
        NotFoundException,
      );
    });
  });
});
