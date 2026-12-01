import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { StorageModule } from '../storage/storage.module.js';
import {
  Student,
  StudentSchema,
} from '../students/schemas/student.schema.js';
import {
  Teacher,
  TeacherSchema,
} from '../teachers/schemas/teacher.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import { ResourcesController } from './resources.controller.js';
import { ResourcesService } from './resources.service.js';
import {
  AssignmentSubmission,
  AssignmentSubmissionSchema,
} from './schemas/assignment-submission.schema.js';
import {
  LearningResource,
  LearningResourceSchema,
} from './schemas/learning-resource.schema.js';

@Module({
  imports: [
    StorageModule,
    MongooseModule.forFeature([
      { name: LearningResource.name, schema: LearningResourceSchema },
      { name: AssignmentSubmission.name, schema: AssignmentSubmissionSchema },
      { name: User.name, schema: UserSchema },
      { name: Teacher.name, schema: TeacherSchema },
      { name: Student.name, schema: StudentSchema },
    ]),
  ],
  controllers: [ResourcesController],
  providers: [ResourcesService],
  exports: [ResourcesService],
})
export class ResourcesModule {}
