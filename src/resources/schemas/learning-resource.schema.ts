import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export const RESOURCE_CATEGORIES = ['material', 'assignment'] as const;
export type ResourceCategory = (typeof RESOURCE_CATEGORIES)[number];

export const RESOURCE_KINDS = ['file', 'link', 'none'] as const;
export type ResourceKind = (typeof RESOURCE_KINDS)[number];

export type LearningResourceDocument = HydratedDocument<LearningResource>;

@Schema({
  timestamps: true,
  collection: 'learning_resources',
})
export class LearningResource {
  @Prop({
    type: String,
    enum: RESOURCE_CATEGORIES,
    required: true,
    index: true,
  })
  category: ResourceCategory;

  @Prop({ required: true, index: true, trim: true })
  moduleId: string;

  @Prop({ required: true, index: true, trim: true })
  batch: string;

  @Prop({ required: true, index: true, trim: true })
  teacherId: string;

  @Prop({ required: true, trim: true, minlength: 3, maxlength: 120 })
  title: string;

  @Prop({ default: '', trim: true })
  description: string;

  @Prop({
    type: String,
    enum: RESOURCE_KINDS,
    default: 'file',
  })
  kind: ResourceKind;

  @Prop({ default: '', trim: true })
  url: string;

  @Prop({ default: '', trim: true })
  storageKey: string;

  @Prop({ default: '', trim: true })
  fileName: string;

  @Prop({ default: '', trim: true })
  mimeType: string;

  @Prop({ default: 0, min: 0 })
  sizeBytes: number;

  @Prop({ default: '', trim: true })
  dueDate: string;

  @Prop({ default: true })
  allowLateSubmission: boolean;
}

export const LearningResourceSchema =
  SchemaFactory.createForClass(LearningResource);

LearningResourceSchema.index({ moduleId: 1, batch: 1, category: 1 });
