import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  CourseModule,
  CourseModuleSchema,
} from '../modules/schemas/module.schema.js';
import {
  Notification,
  NotificationSchema,
} from '../notifications/schemas/notification.schema.js';
import { Counter, CounterSchema } from '../students/schemas/counter.schema.js';
import { Student, StudentSchema } from '../students/schemas/student.schema.js';
import { Teacher, TeacherSchema } from '../teachers/schemas/teacher.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { OnlineClassesController } from './online-classes.controller.js';
import { OnlineClassesService } from './online-classes.service.js';
import {
  OnlineClass,
  OnlineClassSchema,
} from './schemas/online-class.schema.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: OnlineClass.name, schema: OnlineClassSchema },
      { name: Notification.name, schema: NotificationSchema },
      { name: Counter.name, schema: CounterSchema },
      { name: CourseModule.name, schema: CourseModuleSchema },
      { name: User.name, schema: UserSchema },
      { name: Teacher.name, schema: TeacherSchema },
      { name: Student.name, schema: StudentSchema },
    ]),
  ],
  controllers: [OnlineClassesController],
  providers: [OnlineClassesService],
  exports: [OnlineClassesService],
})
export class OnlineClassesModule {}
