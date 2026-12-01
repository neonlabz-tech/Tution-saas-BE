import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { type HydratedDocument, Types } from 'mongoose';

export const SUBMISSION_TYPES = ['file', 'drive'] as const;
export type SubmissionType = (typeof SUBMISSION_TYPES)[number];

export type AssignmentSubmissionDocument = HydratedDocument<AssignmentSubmission>;

@Schema({
  timestamps: true,
  collection: 'assignment_submissions',
})
export class AssignmentSubmission {
  @Prop({
    type: Types.ObjectId,
    ref: 'LearningResource',
    required: true,
    index: true,
  })
  assignmentId: Types.ObjectId;

  @Prop({ required: true, trim: true })
  moduleId: string;

  @Prop({ required: true, trim: true })
  batch: string;

  @Prop({ required: true, index: true, trim: true })
  studentId: string;

  @Prop({ default: '', trim: true })
  studentName: string;

  @Prop({
    type: String,
    enum: SUBMISSION_TYPES,
    required: true,
  })
  submissionType: SubmissionType;

  @Prop({ required: true, trim: true })
  submissionUrl: string;

  @Prop({ default: '', trim: true })
  storageKey: string;

  @Prop({ default: '', trim: true })
  fileName: string;

  @Prop({ type: Date, default: Date.now })
  submittedAt: Date;

  @Prop({ default: false })
  late: boolean;
}

export const AssignmentSubmissionSchema =
  SchemaFactory.createForClass(AssignmentSubmission);

AssignmentSubmissionSchema.index(
  { assignmentId: 1, studentId: 1 },
  { unique: true },
);
