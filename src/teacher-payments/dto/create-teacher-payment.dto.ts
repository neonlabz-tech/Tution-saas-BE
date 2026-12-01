import { z } from 'zod';
import { TEACHER_PAYMENT_STATUSES } from '../schemas/teacher-payment.schema.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const createTeacherPaymentSchema = z.object({
  teacherId: z.string().trim().min(1, 'Teacher ID is required'),
  period: z.string().trim().min(1, 'Payment period is required'),
  baseSalary: z.coerce.number().min(0, 'Base salary must be >= 0'),
  allowances: z.coerce.number().min(0, 'Allowances must be >= 0').optional().default(0),
  deductions: z.coerce.number().min(0, 'Deductions must be >= 0').optional().default(0),
  netAmount: z.coerce.number().min(0, 'Net amount must be >= 0').optional(),
  paymentMethod: z.string().trim().min(1).optional().default('Bank Transfer'),
  paymentDate: z
    .string()
    .trim()
    .regex(isoDateRegex, 'paymentDate must be YYYY-MM-DD')
    .optional()
    .or(z.literal(''))
    .transform((v) => v || undefined),
  referenceNo: z.string().trim().max(120).optional().default(''),
  status: z.enum(TEACHER_PAYMENT_STATUSES).optional().default('pending'),
  notes: z.string().trim().max(1000).optional().default(''),
  logAsExpense: z.boolean().optional().default(false),
});

export type CreateTeacherPaymentDto = z.infer<typeof createTeacherPaymentSchema>;
