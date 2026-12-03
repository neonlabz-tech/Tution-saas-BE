import { z } from 'zod';
import { TEACHER_PAYMENT_STATUSES } from '../schemas/teacher-payment.schema.js';

const isoDateRegex = /^\d{4}-\d{2}-\d{2}$/;

export const updateTeacherPaymentSchema = z.object({
  period: z.string().trim().min(1).optional(),
  baseSalary: z.coerce.number().min(0, 'Base salary must be >= 0').optional(),
  allowances: z.coerce.number().min(0, 'Allowances must be >= 0').optional(),
  deductions: z.coerce.number().min(0, 'Deductions must be >= 0').optional(),
  netAmount: z.coerce.number().min(0, 'Net amount must be >= 0').optional(),
  paymentMethod: z.string().trim().min(1).optional(),
  paymentDate: z
    .string()
    .trim()
    .regex(isoDateRegex, 'paymentDate must be YYYY-MM-DD')
    .optional()
    .or(z.literal(''))
    .transform((v) => v || undefined),
  referenceNo: z.string().trim().max(120).optional(),
  status: z.enum(TEACHER_PAYMENT_STATUSES).optional(),
  notes: z.string().trim().max(1000).optional(),
  logAsExpense: z.boolean().optional(),
});

export type UpdateTeacherPaymentDto = z.infer<typeof updateTeacherPaymentSchema>;
