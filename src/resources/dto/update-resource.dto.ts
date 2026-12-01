import { z } from 'zod';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_KINDS,
} from '../schemas/learning-resource.schema.js';

export const updateResourceSchema = z.object({
  category: z.enum(RESOURCE_CATEGORIES).optional(),
  title: z
    .string()
    .trim()
    .min(3, 'Title must be at least 3 characters')
    .max(120, 'Title must be at most 120 characters')
    .optional(),
  description: z.string().trim().optional(),
  kind: z.enum(RESOURCE_KINDS).optional(),
  url: z.string().trim().optional(),
  storageKey: z.string().trim().optional(),
  fileName: z.string().trim().optional(),
  mimeType: z.string().trim().optional(),
  sizeBytes: z.coerce.number().min(0).optional(),
  dueDate: z.string().trim().optional(),
  allowLateSubmission: z.boolean().optional(),
});

export type UpdateResourceDto = z.infer<typeof updateResourceSchema>;
