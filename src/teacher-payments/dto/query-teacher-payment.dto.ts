import { z } from 'zod';
import { TEACHER_PAYMENT_STATUSES } from '../schemas/teacher-payment.schema.js';

const emptyOrAllToUndefined = (value: unknown) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === 'all' ? undefined : trimmed;
};

const optionalYear = z.preprocess(
  emptyOrAllToUndefined,
  z
    .string()
    .regex(/^\d{4}$/, 'year must be a 4-digit YYYY value')
    .optional(),
);

const optionalTrimmedString = z.preprocess(
  emptyOrAllToUndefined,
  z.string().min(1).optional(),
);

const optionalStatus = z.preprocess(
  emptyOrAllToUndefined,
  z.enum(TEACHER_PAYMENT_STATUSES).optional(),
);

export const teacherMyPaymentsQuerySchema = z.object({
  year: optionalYear,
});

export const adminTeacherPaymentsQuerySchema = z.object({
  teacherId: optionalTrimmedString,
  period: optionalTrimmedString,
  year: optionalYear,
  status: optionalStatus,
});

export type TeacherMyPaymentsQueryDto = z.infer<typeof teacherMyPaymentsQuerySchema>;
export type AdminTeacherPaymentsQueryDto = z.infer<typeof adminTeacherPaymentsQuerySchema>;
