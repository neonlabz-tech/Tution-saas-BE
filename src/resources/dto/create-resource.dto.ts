import { z } from 'zod';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_KINDS,
} from '../schemas/learning-resource.schema.js';

export const createResourceSchema = z
  .object({
    category: z.enum(RESOURCE_CATEGORIES),
    moduleId: z.string().trim().min(1, 'moduleId is required'),
    batch: z.string().trim().min(1, 'batch is required'),
    teacherId: z.string().trim().optional(),
    title: z
      .string()
      .trim()
      .min(3, 'Title must be at least 3 characters')
      .max(120, 'Title must be at most 120 characters'),
    description: z.string().trim().optional().default(''),
    kind: z.enum(RESOURCE_KINDS).optional().default('file'),
    url: z.string().trim().optional().default(''),
    storageKey: z.string().trim().optional().default(''),
    fileName: z.string().trim().optional().default(''),
    mimeType: z.string().trim().optional().default(''),
    sizeBytes: z.coerce.number().min(0).optional().default(0),
    dueDate: z.string().trim().optional().default(''),
    allowLateSubmission: z.boolean().optional().default(true),
  })
  .refine(
    (data) => data.category !== 'assignment' || Boolean(data.dueDate),
    {
      message: 'Deadline (dueDate) is required for assignments.',
      path: ['dueDate'],
    },
  );

export type CreateResourceDto = z.infer<typeof createResourceSchema>;
