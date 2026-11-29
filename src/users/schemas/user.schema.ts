import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import type { HydratedDocument } from 'mongoose';
import { Role } from '../../enums/role.enum.js';

export type UserDocument = HydratedDocument<User>;

@Schema({ timestamps: true, collection: 'users' })
export class User {
  @Prop({ required: true, unique: true, index: true, trim: true })
  id: string;

  @Prop({ required: true, trim: true })
  fullName: string;

  @Prop({ required: true, unique: true, lowercase: true, trim: true })
  email: string;

  @Prop({ required: true, select: false })
  passwordHash: string;

  @Prop({
    type: String,
    enum: Object.values(Role),
    default: Role.ADMIN,
  })
  role: Role;

  @Prop({ default: true })
  isActive: boolean;

  @Prop({ type: Date, default: null })
  lastLoginAt: Date | null;

  @Prop({ type: String, default: null, index: true, select: false })
  resetPasswordToken?: string | null;

  @Prop({ type: Date, default: null, select: false })
  resetPasswordExpires?: Date | null;

  @Prop({ type: String, default: null, index: true })
  studentId?: string | null;

  @Prop({ type: String, default: null, index: true })
  teacherId?: string | null;

  @Prop({ type: Boolean, default: false })
  mustChangePassword?: boolean;
}

export const UserSchema = SchemaFactory.createForClass(User);
