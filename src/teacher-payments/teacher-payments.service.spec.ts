import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Role } from '../enums/role.enum.js';
import { TxType } from '../enums/status.enum.js';
import { TeacherPaymentsService } from './teacher-payments.service.js';

function createLeanChain<T>(value: T) {
  return {
    select: vi.fn().mockReturnThis(),
    sort: vi.fn().mockReturnThis(),
    lean: vi.fn().mockReturnThis(),
    exec: vi.fn().mockResolvedValue(value),
  };
}

describe('TeacherPaymentsService', () => {
  let service: TeacherPaymentsService;
  let teacherPaymentModel: {
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
    create: ReturnType<typeof vi.fn>;
    findOneAndUpdate: ReturnType<typeof vi.fn>;
    deleteOne: ReturnType<typeof vi.fn>;
  };
  let teacherModel: {
    find: ReturnType<typeof vi.fn>;
    findOne: ReturnType<typeof vi.fn>;
  };
  let userModel: {
    findOne: ReturnType<typeof vi.fn>;
  };
  let transactionModel: {
    create: ReturnType<typeof vi.fn>;
    findOneAndUpdate: ReturnType<typeof vi.fn>;
    deleteOne: ReturnType<typeof vi.fn>;
  };
  let counterModel: {
    findOneAndUpdate: ReturnType<typeof vi.fn>;
  };

  const teacherUser = {
    sub: 'USR-TCH-1',
    email: 'kaja@eduflow.lk',
    fullName: 'Kajaluxmy',
    role: Role.TEACHER,
  };

  const teacherDoc = {
    id: 'TCH-001',
    fullName: 'Kajaluxmy',
    email: 'kaja@eduflow.lk',
    phone: '0771234567',
    specialization: 'Physics',
  };

  beforeEach(() => {
    teacherPaymentModel = {
      find: vi.fn(),
      findOne: vi.fn(),
      create: vi.fn(),
      findOneAndUpdate: vi.fn(),
      deleteOne: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 1 }) }),
    };
    teacherModel = {
      find: vi.fn().mockReturnValue(createLeanChain([teacherDoc])),
      findOne: vi.fn().mockReturnValue(createLeanChain(teacherDoc)),
    };
    userModel = {
      findOne: vi.fn().mockReturnValue(
        createLeanChain({ id: 'USR-TCH-1', teacherId: 'TCH-001', email: 'kaja@eduflow.lk' }),
      ),
    };
    transactionModel = {
      create: vi.fn().mockResolvedValue({}),
      findOneAndUpdate: vi.fn().mockReturnValue(createLeanChain({ id: 'TX-2026-001' })),
      deleteOne: vi.fn().mockReturnValue({ exec: vi.fn().mockResolvedValue({ deletedCount: 1 }) }),
    };
    let seq = 0;
    counterModel = {
      findOneAndUpdate: vi.fn().mockImplementation(() => {
        seq += 1;
        return createLeanChain({ seq });
      }),
    };

    service = new TeacherPaymentsService(
      teacherPaymentModel as never,
      teacherModel as never,
      userModel as never,
      transactionModel as never,
      counterModel as never,
    );
  });

  describe('getMyPayments', () => {
    it('resolves teacherId from user, filters by year, and computes summary', async () => {
      const payments = [
        {
          id: 'TPAY-2026-001',
          receiptNo: 'TCH-RCP-2026-001',
          teacherId: 'TCH-001',
          period: '2026-10',
          baseSalary: 60000,
          allowances: 5000,
          deductions: 0,
          netAmount: 65000,
          paymentMethod: 'Bank Transfer',
          paymentDate: '2026-10-31',
          referenceNo: 'REF-1',
          status: 'paid',
          notes: '',
          logAsExpense: true,
          transactionId: 'TX-2026-001',
        },
        {
          id: 'TPAY-2026-002',
          receiptNo: 'TCH-RCP-2026-002',
          teacherId: 'TCH-001',
          period: '2026-11',
          baseSalary: 70000,
          allowances: 5000,
          deductions: 0,
          netAmount: 75000,
          paymentMethod: 'Bank Transfer',
          paymentDate: '2026-11-30',
          referenceNo: 'REF-2',
          status: 'paid',
          notes: '',
          logAsExpense: true,
          transactionId: 'TX-2026-002',
        },
        {
          id: 'TPAY-2026-003',
          teacherId: 'TCH-001',
          period: '2026-12',
          baseSalary: 70000,
          allowances: 0,
          deductions: 0,
          netAmount: 70000,
          paymentMethod: 'Bank Transfer',
          referenceNo: '',
          status: 'pending',
          notes: '',
          logAsExpense: false,
        },
      ];

      teacherPaymentModel.find.mockReturnValue(createLeanChain(payments));

      const result = await service.getMyPayments(teacherUser, { year: '2026' });

      expect(teacherPaymentModel.find).toHaveBeenCalledWith(
        expect.objectContaining({
          teacherId: 'TCH-001',
          $or: expect.any(Array),
        }),
      );
      expect(result.items).toHaveLength(3);
      expect(result.summary).toEqual({
        totalPaid: 140000,
        monthlyAverage: 70000,
        pending: 70000,
      });
    });
  });

  describe('getMyPaymentById', () => {
    it('returns the payment record when owned by logged-in teacher', async () => {
      teacherPaymentModel.findOne.mockReturnValue(
        createLeanChain({
          id: 'TPAY-2026-001',
          receiptNo: 'TCH-RCP-2026-001',
          teacherId: 'TCH-001',
          period: '2026-11',
          baseSalary: 75000,
          allowances: 0,
          deductions: 0,
          netAmount: 75000,
          paymentMethod: 'Bank Transfer',
          paymentDate: '2026-11-30',
          referenceNo: '',
          status: 'paid',
          notes: '',
          logAsExpense: false,
        }),
      );

      const item = await service.getMyPaymentById(teacherUser, 'TPAY-2026-001');
      expect(item.id).toBe('TPAY-2026-001');
      expect(item.teacher?.fullName).toBe('Kajaluxmy');
    });

    it('throws ForbiddenException when payment belongs to another teacher', async () => {
      teacherPaymentModel.findOne.mockReturnValue(
        createLeanChain({
          id: 'TPAY-2026-099',
          teacherId: 'TCH-999',
          period: '2026-11',
          baseSalary: 50000,
          netAmount: 50000,
          status: 'paid',
        }),
      );

      await expect(
        service.getMyPaymentById(teacherUser, 'TPAY-2026-099'),
      ).rejects.toThrow(ForbiddenException);
    });

    it('throws NotFoundException when payment does not exist', async () => {
      teacherPaymentModel.findOne.mockReturnValue(createLeanChain(null));

      await expect(
        service.getMyPaymentById(teacherUser, 'TPAY-DOES-NOT-EXIST'),
      ).rejects.toThrow(NotFoundException);
    });
  });

  describe('create', () => {
    it('creates a pending payment without receiptNo or Finance transaction', async () => {
      teacherPaymentModel.create.mockImplementation(async (doc) => doc);

      const created = await service.create(
        {
          teacherId: 'TCH-001',
          period: '2026-12',
          baseSalary: 80000,
          allowances: 5000,
          deductions: 2000,
          paymentMethod: 'Bank Transfer',
          referenceNo: '',
          status: 'pending',
          notes: 'December salary',
          logAsExpense: true,
        },
        'Admin',
        new Date('2026-12-01T10:00:00Z'),
      );

      expect(created.id).toBe('TPAY-2026-001');
      expect(created.receiptNo).toBeNull();
      expect(created.netAmount).toBe(83000);
      expect(created.transactionId).toBeNull();
      expect(transactionModel.create).not.toHaveBeenCalled();
    });

    it('creates a paid payment with auto-generated TCH-RCP receipt and Lecturer fees expense transaction', async () => {
      teacherPaymentModel.create.mockImplementation(async (doc) => doc);

      const created = await service.create(
        {
          teacherId: 'TCH-001',
          period: '2026-11',
          baseSalary: 75000,
          allowances: 5000,
          deductions: 0,
          paymentMethod: 'Bank Transfer',
          paymentDate: '2026-11-30',
          referenceNo: 'TXN-555',
          status: 'paid',
          notes: '',
          logAsExpense: true,
        },
        'Admin',
        new Date('2026-12-01T10:00:00Z'),
      );

      expect(created.id).toBe('TPAY-2026-001');
      expect(created.receiptNo).toBe('TCH-RCP-2026-002');
      expect(created.transactionId).toBe('TX-2026-003');
      expect(transactionModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          id: 'TX-2026-003',
          type: TxType.EXPENSE,
          category: 'Lecturer fees',
          amount: 80000,
          date: '2026-11-30',
          method: 'Bank Transfer',
        }),
      );
    });
  });

  describe('update', () => {
    it('generates receiptNo and logs Finance expense when marking pending payment as paid', async () => {
      const existing = {
        _id: 'mongo-id-1',
        id: 'TPAY-2026-001',
        teacherId: 'TCH-001',
        period: '2026-11',
        baseSalary: 75000,
        allowances: 0,
        deductions: 0,
        netAmount: 75000,
        paymentMethod: 'Bank Transfer',
        referenceNo: '',
        status: 'pending',
        notes: '',
        logAsExpense: false,
      };
      teacherPaymentModel.findOne.mockReturnValue(createLeanChain(existing));
      teacherPaymentModel.findOneAndUpdate.mockReturnValue(
        createLeanChain({
          ...existing,
          status: 'paid',
          receiptNo: 'TCH-RCP-2026-001',
          paymentDate: '2026-12-01',
          logAsExpense: true,
          transactionId: 'TX-2026-002',
        }),
      );

      const updated = await service.update(
        'TPAY-2026-001',
        { status: 'paid', logAsExpense: true },
        new Date('2026-12-01T10:00:00Z'),
      );

      expect(teacherPaymentModel.findOneAndUpdate).toHaveBeenCalledWith(
        { _id: 'mongo-id-1' },
        expect.objectContaining({
          $set: expect.objectContaining({
            status: 'paid',
            receiptNo: 'TCH-RCP-2026-001',
            paymentDate: '2026-12-01',
            logAsExpense: true,
            transactionId: 'TX-2026-002',
          }),
        }),
        { returnDocument: 'after' },
      );
      expect(transactionModel.create).toHaveBeenCalledWith(
        expect.objectContaining({
          type: TxType.EXPENSE,
          category: 'Lecturer fees',
          amount: 75000,
        }),
      );
      expect(updated.receiptNo).toBe('TCH-RCP-2026-001');
    });
  });

  describe('remove', () => {
    it('deletes the payment and its linked Finance transaction', async () => {
      teacherPaymentModel.findOne.mockReturnValue(
        createLeanChain({
          _id: 'mongo-id-1',
          id: 'TPAY-2026-001',
          transactionId: 'TX-2026-001',
        }),
      );

      const res = await service.remove('TPAY-2026-001');

      expect(transactionModel.deleteOne).toHaveBeenCalledWith({ id: 'TX-2026-001' });
      expect(teacherPaymentModel.deleteOne).toHaveBeenCalledWith({ _id: 'mongo-id-1' });
      expect(res).toEqual({ deleted: true, id: 'TPAY-2026-001' });
    });
  });
});
