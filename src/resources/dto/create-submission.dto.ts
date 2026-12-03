import { z } from 'zod';
import { SUBMISSION_TYPES } from '../schemas/assignment-submission.schema.js';

export const createSubmissionSchema = z.object({
  submissionType: z.enum(SUBMISSION_TYPES),
  submissionUrl: z.string().trim().min(1, 'submissionUrl is required'),
  storageKey: z.string().trim().optional().default(''),
  fileName: z.string().trim().optional().default(''),
  studentId: z.string().trim().optional(),
  studentName: z.string().trim().optional(),
});

export type CreateSubmissionDto = z.infer<typeof createSubmissionSchema>;
