import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import {
  Transaction,
  TransactionSchema,
} from '../finance/schemas/transaction.schema.js';
import { Counter, CounterSchema } from '../students/schemas/counter.schema.js';
import { Teacher, TeacherSchema } from '../teachers/schemas/teacher.schema.js';
import { User, UserSchema } from '../users/schemas/user.schema.js';
import {
  TeacherPayment,
  TeacherPaymentSchema,
} from './schemas/teacher-payment.schema.js';
import { TeacherPaymentsController } from './teacher-payments.controller.js';
import { TeacherPaymentsService } from './teacher-payments.service.js';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: TeacherPayment.name, schema: TeacherPaymentSchema },
      { name: Teacher.name, schema: TeacherSchema },
      { name: User.name, schema: UserSchema },
      { name: Transaction.name, schema: TransactionSchema },
      { name: Counter.name, schema: CounterSchema },
    ]),
  ],
  controllers: [TeacherPaymentsController],
  providers: [TeacherPaymentsService],
  exports: [TeacherPaymentsService],
})
export class TeacherPaymentsModule {}
