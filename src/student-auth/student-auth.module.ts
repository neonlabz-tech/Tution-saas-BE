import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { JwtModule } from '@nestjs/jwt';
import { MongooseModule } from '@nestjs/mongoose';
import {
  AttendanceRecord,
  AttendanceRecordSchema,
} from '../attendance/schemas/attendance.schema.js';
import { Batch, BatchSchema } from '../batches/schemas/batch.schema.js';
import { getJwtModuleOptions } from '../config/auth.config.js';
import {
  Transaction,
  TransactionSchema,
} from '../finance/schemas/transaction.schema.js';
import {
  CourseModule,
  CourseModuleSchema,
} from '../modules/schemas/module.schema.js';
import { Notice, NoticeSchema } from '../notices/schemas/notice.schema.js';
import { NotificationsModule } from '../notifications/notifications.module.js';
import {
  Notification,
  NotificationSchema,
} from '../notifications/schemas/notification.schema.js';
import {
  OnlineClass,
  OnlineClassSchema,
} from '../online-classes/schemas/online-class.schema.js';
import { Payment, PaymentSchema } from '../payments/schemas/payment.schema.js';
import {
  Settings,
  SettingsSchema,
} from '../settings/schemas/settings.schema.js';
import { Student, StudentSchema } from '../students/schemas/student.schema.js';
import { StudentsModule } from '../students/students.module.js';
import { Teacher, TeacherSchema } from '../teachers/schemas/teacher.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { LoginRateLimiterService } from '../auth/login-rate-limiter.service.js';
import { StudentJwtGuard } from './guards/student-jwt.guard.js';
import { StudentAuthController } from './student-auth.controller.js';
import { StudentAuthService } from './student-auth.service.js';

import { AuthModule } from '../auth/auth.module.js';

@Module({
  imports: [
    AuthModule,
    ConfigModule,
    StudentsModule,
    NotificationsModule,
    JwtModule.registerAsync({
      imports: [ConfigModule],
      inject: [ConfigService],
      useFactory: getJwtModuleOptions,
    }),
    MongooseModule.forFeature([
      { name: User.name, schema: UserSchema },
      { name: Student.name, schema: StudentSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: CourseModule.name, schema: CourseModuleSchema },
      { name: Teacher.name, schema: TeacherSchema },
      { name: OnlineClass.name, schema: OnlineClassSchema },
      { name: Notice.name, schema: NoticeSchema },
      { name: Payment.name, schema: PaymentSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: AttendanceRecord.name, schema: AttendanceRecordSchema },
      { name: Batch.name, schema: BatchSchema },
      { name: Settings.name, schema: SettingsSchema },
    ]),
  ],
  controllers: [StudentAuthController],
  providers: [StudentAuthService, StudentJwtGuard, LoginRateLimiterService],
  exports: [StudentAuthService, StudentJwtGuard],
})
export class StudentAuthModule {}
