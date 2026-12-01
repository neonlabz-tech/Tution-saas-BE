import { z } from 'zod';
import { RESOURCE_CATEGORIES } from '../schemas/learning-resource.schema.js';

const emptyOrAllToUndefined = (value: unknown) => {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  return !trimmed || trimmed.toLowerCase() === 'all' ? undefined : trimmed;
};

export const queryResourceSchema = z.object({
  moduleId: z.preprocess(emptyOrAllToUndefined, z.string().min(1).optional()),
  batch: z.preprocess(emptyOrAllToUndefined, z.string().min(1).optional()),
  category: z.preprocess(
    emptyOrAllToUndefined,
    z.enum(RESOURCE_CATEGORIES).optional(),
  ),
});

export type QueryResourceDto = z.infer<typeof queryResourceSchema>;
