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
  createResourceSchema,
  type CreateResourceDto,
} from './dto/create-resource.dto.js';
import {
  createSubmissionSchema,
  type CreateSubmissionDto,
} from './dto/create-submission.dto.js';
import {
  queryResourceSchema,
  type QueryResourceDto,
} from './dto/query-resource.dto.js';
import {
  updateResourceSchema,
  type UpdateResourceDto,
} from './dto/update-resource.dto.js';
import { ResourcesService } from './resources.service.js';
import {
  RESOURCE_CATEGORIES,
  RESOURCE_KINDS,
} from './schemas/learning-resource.schema.js';
import { SUBMISSION_TYPES } from './schemas/assignment-submission.schema.js';

@ApiTags('Resources')
@ApiBearerAuth('access-token')
@Controller('resources')
export class ResourcesController {
  constructor(
    @Inject(ResourcesService)
    private readonly resourcesService: ResourcesService,
  ) {}

  @Get()
  @AllowedRoles(Role.TEACHER, Role.ADMIN, Role.SUPER_ADMIN, Role.STUDENT)
  @ApiOperation({
    summary: 'List study materials & assignments filtered by moduleId, batch, and category',
  })
  @ApiQuery({ name: 'moduleId', required: false })
  @ApiQuery({ name: 'batch', required: false })
  @ApiQuery({ name: 'category', required: false, enum: RESOURCE_CATEGORIES })
  @ApiResponse({ status: 200, description: 'Learning resources retrieved' })
  findAll(
    @Query({ schema: queryResourceSchema }) query: QueryResourceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resourcesService.findAll(query, user);
  }

  @Post()
  @AllowedRoles(Role.TEACHER, Role.ADMIN, Role.SUPER_ADMIN)
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create a study material or assignment' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['category', 'moduleId', 'batch', 'title'],
      properties: {
        category: { type: 'string', enum: [...RESOURCE_CATEGORIES] },
        moduleId: { type: 'string', example: 'MOD-001' },
        batch: { type: 'string', example: '2026-A Morning' },
        title: { type: 'string', example: 'Chapter 3 Worksheet' },
        description: { type: 'string' },
        kind: { type: 'string', enum: [...RESOURCE_KINDS], default: 'file' },
        url: { type: 'string' },
        storageKey: { type: 'string' },
        fileName: { type: 'string' },
        mimeType: { type: 'string' },
        sizeBytes: { type: 'number' },
        dueDate: { type: 'string', example: '2026-12-10T23:59' },
        allowLateSubmission: { type: 'boolean', default: true },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Learning resource created' })
  create(
    @Body({ schema: createResourceSchema }) dto: CreateResourceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resourcesService.create(dto, user);
  }

  @Patch(':id')
  @AllowedRoles(Role.TEACHER, Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'Update a study material or assignment' })
  @ApiParam({ name: 'id', description: 'LearningResource MongoDB _id' })
  @ApiResponse({ status: 200, description: 'Learning resource updated' })
  @ApiResponse({ status: 403, description: 'Not allowed to modify this resource' })
  @ApiResponse({ status: 404, description: 'Resource not found' })
  update(
    @Param('id') id: string,
    @Body({ schema: updateResourceSchema }) dto: UpdateResourceDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resourcesService.update(id, dto, user);
  }

  @Delete(':id')
  @AllowedRoles(Role.TEACHER, Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({
    summary: 'Delete a resource, its submissions, and associated R2 files',
  })
  @ApiParam({ name: 'id', description: 'LearningResource MongoDB _id' })
  @ApiResponse({ status: 200, description: 'Learning resource deleted' })
  @ApiResponse({ status: 403, description: 'Not allowed to delete this resource' })
  @ApiResponse({ status: 404, description: 'Resource not found' })
  remove(
    @Param('id') id: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resourcesService.remove(id, user);
  }

  @Get(':id/submissions')
  @AllowedRoles(Role.TEACHER, Role.ADMIN, Role.SUPER_ADMIN)
  @ApiOperation({ summary: 'List all student submissions for an assignment' })
  @ApiParam({ name: 'id', description: 'Assignment LearningResource MongoDB _id' })
  @ApiResponse({ status: 200, description: 'Assignment submissions retrieved' })
  @ApiResponse({ status: 404, description: 'Resource not found' })
  getSubmissions(@Param('id') id: string) {
    return this.resourcesService.getSubmissions(id);
  }

  @Post(':id/submissions')
  @AllowedRoles(Role.STUDENT)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Submit or re-submit work for an assignment (Student only)' })
  @ApiParam({ name: 'id', description: 'Assignment LearningResource MongoDB _id' })
  @ApiBody({
    schema: {
      type: 'object',
      required: ['submissionType', 'submissionUrl'],
      properties: {
        submissionType: { type: 'string', enum: [...SUBMISSION_TYPES] },
        submissionUrl: { type: 'string' },
        storageKey: { type: 'string' },
        fileName: { type: 'string' },
      },
    },
  })
  @ApiResponse({ status: 200, description: 'Assignment submission saved' })
  @ApiResponse({ status: 400, description: 'Deadline has passed or invalid payload' })
  @ApiResponse({ status: 404, description: 'Assignment not found' })
  submitAssignment(
    @Param('id') id: string,
    @Body({ schema: createSubmissionSchema }) dto: CreateSubmissionDto,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.resourcesService.submitAssignment(id, dto, user);
  }
}
