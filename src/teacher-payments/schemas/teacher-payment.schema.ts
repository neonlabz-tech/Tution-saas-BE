import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';

export const TEACHER_PAYMENT_STATUSES = [
  'paid',
  'pending',
  'processing',
  'cancelled',
] as const;
export type TeacherPaymentStatus = (typeof TEACHER_PAYMENT_STATUSES)[number];

export type TeacherPaymentDocument = HydratedDocument<TeacherPayment>;

@Schema({
  timestamps: true,
  collection: 'teacher_payments',
})
export class TeacherPayment {
  @Prop({ required: true, unique: true, index: true, trim: true })
  id: string;

  @Prop({ type: String, unique: true, sparse: true, trim: true })
  receiptNo?: string;

  @Prop({ required: true, index: true, trim: true })
  teacherId: string;

  @Prop({ required: true, index: true, trim: true })
  period: string;

  @Prop({ required: true, min: 0, default: 0 })
  baseSalary: number;

  @Prop({ default: 0, min: 0 })
  allowances: number;

  @Prop({ default: 0, min: 0 })
  deductions: number;

  @Prop({ required: true, min: 0 })
  netAmount: number;

  @Prop({ default: 'Bank Transfer', trim: true })
  paymentMethod: string;

  @Prop({ type: String, default: undefined, index: true, trim: true })
  paymentDate?: string;

  @Prop({ default: '', trim: true })
  referenceNo: string;

  @Prop({
    type: String,
    enum: TEACHER_PAYMENT_STATUSES,
    default: 'pending',
    index: true,
  })
  status: TeacherPaymentStatus;

  @Prop({ default: '', trim: true })
  notes: string;

  @Prop({ default: false })
  logAsExpense: boolean;

  @Prop({ type: String, default: undefined, index: true, trim: true })
  transactionId?: string;

  @Prop({ type: String, default: undefined, trim: true })
  paidBy?: string;
}

export const TeacherPaymentSchema = SchemaFactory.createForClass(TeacherPayment);
