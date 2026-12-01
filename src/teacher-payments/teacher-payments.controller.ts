import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Param,
  Patch,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiBody,
  ApiOperation,
  ApiParam,
  ApiQuery,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../decorators/current-user.decorator.js';
import { AllowedRoles } from '../decorators/roles.decorator.js';
import { Role } from '../enums/role.enum.js';
import {
  createTeacherPaymentSchema,
  type CreateTeacherPaymentDto,
} from './dto/create-teacher-payment.dto.js';
import {
  adminTeacherPaymentsQuerySchema,
  type AdminTeacherPaymentsQueryDto,
  teacherMyPaymentsQuerySchema,
  type TeacherMyPaymentsQueryDto,
} from './dto/query-teacher-payment.dto.js';
import {
  updateTeacherPaymentSchema,
  type UpdateTeacherPaymentDto,
} from './dto/update-teacher-payment.dto.js';
import { TEACHER_PAYMENT_STATUSES } from './schemas/teacher-payment.schema.js';
import { TeacherPaymentsService } from './teacher-payments.service.js';

@ApiTags('Teacher Payments')
@ApiBearerAuth('access-token')
@Controller('teacher-payments')
export class TeacherPaymentsController {
  constructor(
    @Inject(TeacherPaymentsService)
    private readonly teacherPaymentsService: TeacherPaymentsService,
  ) {}

  @Get('me')
  @AllowedRoles(Role.TEACHER)
  @ApiOperation({
    summary: 'Fetch salary & payout history for the logged-in teacher',
  })
  @ApiQuery({ name: 'year', required: false, example: '2026' })
  @ApiResponse({ status: 200, description: 'Teacher payment history and summary' })
  getMyPayments(
    @CurrentUser() user: AuthenticatedUser,
    @Query({ schema: teacherMyPaymentsQuerySchema })
    query: TeacherMyPaymentsQueryDto,
  ) {
    return this.teacherPaymentsService.getMyPayments(user, query);
  }

  @Get('me/:id')
  @AllowedRoles(Role.TEACHER)
  @ApiOperation({
    summary: 'Fetch a single payment record owned by the logged-in teacher',
  })
  @ApiParam({ name: 'id', description: 'Payment ID (TPAY-...), receiptNo, or _id' })
  @ApiResponse({ status: 200, description: 'Teacher payment record retrieved' })
  @ApiResponse({ status: 403, description: 'Payment belongs to another teacher' })
  @ApiResponse({ status: 404, description: 'Teacher payment not found' })
  getMyPaymentById(
    @CurrentUser() user: AuthenticatedUser,
    @Param('id') id: string,
  ) {
    return this.teacherPaymentsService.getMyPaymentById(user, id);
  }

  @Get()
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({
    summary: 'List all teacher payments with optional filters (Admin only)',
  })
  @ApiQuery({ name: 'teacherId', required: false })
  @ApiQuery({ name: 'period', required: false })
  @ApiQuery({ name: 'year', required: false, example: '2026' })
  @ApiQuery({ name: 'status', required: false, enum: TEACHER_PAYMENT_STATUSES })
  @ApiResponse({ status: 200, description: 'Teacher payments list retrieved' })
  findAll(
    @Query({ schema: adminTeacherPaymentsQuerySchema })
    query: AdminTeacherPaymentsQueryDto,
  ) {
    return this.teacherPaymentsService.findAll(query);
  }

  @Get(':id')
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Get a single teacher payment by ID, receiptNo, or _id (Admin only)',
  })
  @ApiParam({ name: 'id', description: 'Payment ID (TPAY-...), receiptNo, or _id' })
  @ApiResponse({ status: 200, description: 'Teacher payment retrieved' })
  @ApiResponse({ status: 404, description: 'Teacher payment not found' })
  findOne(@Param('id') id: string) {
    return this.teacherPaymentsService.findOne(id);
  }

  @Post()
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({
    summary: 'Create a teacher payment and optionally log it as a Finance expense',
  })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['teacherId', 'period', 'baseSalary'],
      properties: {
        teacherId: { type: 'string', example: 'TCH-001' },
        period: { type: 'string', example: '2026-11' },
        baseSalary: { type: 'number', example: 75000 },
        allowances: { type: 'number', example: 5000 },
        deductions: { type: 'number', example: 0 },
        netAmount: { type: 'number', example: 80000 },
        paymentMethod: { type: 'string', example: 'Bank Transfer' },
        paymentDate: { type: 'string', example: '2026-11-30' },
        referenceNo: { type: 'string', example: 'TXN-98431' },
        status: { type: 'string', enum: [...TEACHER_PAYMENT_STATUSES], default: 'pending' },
        notes: { type: 'string' },
        logAsExpense: { type: 'boolean', default: false },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Teacher payment created' })
  @ApiResponse({ status: 404, description: 'Teacher not found' })
  create(
    @Body({ schema: createTeacherPaymentSchema }) dto: CreateTeacherPaymentDto,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    const paidBy = user?.fullName || user?.email || user?.sub;
    return this.teacherPaymentsService.create(dto, paidBy);
  }

  @Patch(':id')
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Update a teacher payment or mark it as paid (Admin only)',
  })
  @ApiParam({ name: 'id', description: 'Payment ID (TPAY-...), receiptNo, or _id' })
  @ApiResponse({ status: 200, description: 'Teacher payment updated' })
  @ApiResponse({ status: 404, description: 'Teacher payment not found' })
  update(
    @Param('id') id: string,
    @Body({ schema: updateTeacherPaymentSchema }) dto: UpdateTeacherPaymentDto,
  ) {
    return this.teacherPaymentsService.update(id, dto);
  }

  @Delete(':id')
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Delete a teacher payment and its linked Finance expense if present',
  })
  @ApiParam({ name: 'id', description: 'Payment ID (TPAY-...), receiptNo, or _id' })
  @ApiResponse({ status: 200, description: 'Teacher payment deleted' })
  @ApiResponse({ status: 404, description: 'Teacher payment not found' })
  remove(@Param('id') id: string) {
    return this.teacherPaymentsService.remove(id);
  }
}
