import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  MaxFileSizeValidator,
  Param,
  ParseFilePipe,
  Patch,
  Post,
  Query,
  Req,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Request, Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import {
  ApiBearerAuth,
  ApiBody,
  ApiConsumes,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
} from '@nestjs/swagger';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../decorators/current-user.decorator.js';
import { AllowedRoles } from '../decorators/roles.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { Role } from '../enums/role.enum.js';
import { CreateNoticeDto } from './dto/create-notice.dto.js';
import {
  NoticeDeletedEnvelopeDto,
  NoticeEnvelopeDto,
  NoticeErrorDto,
  NoticeListEnvelopeDto,
} from './dto/notice-response.dto.js';
import { QueryNoticeDto } from './dto/query-notice.dto.js';
import { UpdateNoticeDto } from './dto/update-notice.dto.js';
import {
  type AttachmentDownloadResult,
  type NoticeFindOptions,
  type NoticeListResult,
  type NoticeView,
  NoticesService,
  type UploadedNoticeFile,
} from './notices.service.js';

const MAX_ATTACHMENT_BYTES = 10 * 1024 * 1024;
const ALLOWED_ATTACHMENT_MIME_TYPES = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/csv',
  'application/csv',
]);
const EXCEL_EXT_RE = /\.(xlsx?|csv)$/i;

function isAllowedNoticeAttachment(file: UploadedNoticeFile): boolean {
  if (ALLOWED_ATTACHMENT_MIME_TYPES.has(file.mimetype)) return true;
  if (
    (!file.mimetype || file.mimetype === 'application/octet-stream') &&
    EXCEL_EXT_RE.test(file.originalname)
  ) {
    return true;
  }
  return false;
}

const MANAGER_ROLES: Role[] = [Role.ADMIN, Role.SUPER_ADMIN];
const AUTHOR_ROLES: Role[] = [Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER];

/** Admins see every notice; other portals only see live (active) ones. */
function viewOptions(user?: AuthenticatedUser): NoticeFindOptions {
  return { activeOnly: !user || !MANAGER_ROLES.includes(user.role) };
}

const ID_PARAM = { name: 'id', description: 'Notice ID (e.g. NTC-001)', example: 'NTC-001' };
const NOT_FOUND = { status: 404, description: 'Notice not found', type: NoticeErrorDto };
const BAD_REQUEST = { status: 400, description: 'Validation failed', type: NoticeErrorDto };
const FORBIDDEN = { status: 403, description: 'Admin / super admin only', type: NoticeErrorDto };

@ApiTags('Notices')
@ApiBearerAuth('access-token')
@Controller('notices')
export class NoticesController {
  constructor(
    @Inject(NoticesService) private readonly noticesService: NoticesService,
  ) {}

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Get()
  @ApiOperation({
    summary: 'Fetch notices with filters and per-state counts',
    description:
      'Admins get all notices. Teachers/students only get active notices.',
  })
  @ApiResponse({ status: 200, description: 'Notices and per-state counts', type: NoticeListEnvelopeDto })
  @ApiResponse(BAD_REQUEST)
  async getNotices(
    @Query() query: QueryNoticeDto,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeListResult> {
    return this.noticesService.findAll(query, viewOptions(user));
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Get(':id')
  @ApiOperation({ summary: 'Fetch a single notice' })
  @ApiParam(ID_PARAM)
  @ApiResponse({ status: 200, description: 'Notice details', type: NoticeEnvelopeDto })
  @ApiResponse(NOT_FOUND)
  async getNotice(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeView> {
    return this.noticesService.findById(id, viewOptions(user));
  }

  @Post()
  @AllowedRoles(...AUTHOR_ROLES)
  @ApiOperation({ summary: 'Create a notice (admin or teacher)' })
  @ApiResponse({ status: 201, description: 'Notice created', type: NoticeEnvelopeDto })
  @ApiResponse(BAD_REQUEST)
  @ApiResponse(FORBIDDEN)
  async createNotice(
    @Body() dto: CreateNoticeDto,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeView> {
    return this.noticesService.create(dto, user);
  }

  @Patch(':id')
  @AllowedRoles(...AUTHOR_ROLES)
  @ApiOperation({ summary: 'Update a notice (admin, or teacher for own notices). Send only the fields to change.' })
  @ApiParam(ID_PARAM)
  @ApiResponse({ status: 200, description: 'Notice updated', type: NoticeEnvelopeDto })
  @ApiResponse(BAD_REQUEST)
  @ApiResponse(FORBIDDEN)
  @ApiResponse(NOT_FOUND)
  async updateNotice(
    @Param('id') id: string,
    @Body() dto: UpdateNoticeDto,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeView> {
    return this.noticesService.update(id, dto, user);
  }

  @Delete(':id')
  @AllowedRoles(...AUTHOR_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Permanently delete a notice (admin, or teacher for own notices). Cannot be undone.' })
  @ApiParam(ID_PARAM)
  @ApiResponse({ status: 200, description: 'Notice deleted', type: NoticeDeletedEnvelopeDto })
  @ApiResponse(FORBIDDEN)
  @ApiResponse(NOT_FOUND)
  async deleteNotice(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<{ deleted: true; id: string }> {
    return this.noticesService.delete(id, user);
  }

  @Post(':id/attachment')
  @AllowedRoles(...AUTHOR_ROLES)
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_ATTACHMENT_BYTES },
    }),
  )
  @ApiConsumes('multipart/form-data')
  @ApiOperation({ summary: 'Upload a PDF, image, or Excel marks attachment (max 10 MB)' })
  @ApiParam(ID_PARAM)
  @ApiBody({
    schema: {
      type: 'object',
      required: ['file'],
      properties: {
        file: { type: 'string', format: 'binary' },
      },
    },
  })
  @ApiResponse({ status: 201, description: 'Attachment uploaded', type: NoticeEnvelopeDto })
  @ApiResponse(BAD_REQUEST)
  @ApiResponse(FORBIDDEN)
  @ApiResponse(NOT_FOUND)
  async uploadAttachment(
    @Param('id') id: string,
    @UploadedFile(
      new ParseFilePipe({
        validators: [
          new MaxFileSizeValidator({ maxSize: MAX_ATTACHMENT_BYTES }),
        ],
      }),
    )
    file: UploadedNoticeFile,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeView> {
    if (!isAllowedNoticeAttachment(file)) {
      throw new BadRequestException(
        'Invalid file type. Allowed: Excel (.xlsx, .xls, .csv), PDF, or PNG/JPG/WebP image',
      );
    }
    return this.noticesService.uploadAttachment(id, file, user);
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Get(':id/attachment')
  @ApiOperation({
    summary: 'Get a short-lived presigned download URL for a notice attachment',
  })
  @ApiParam(ID_PARAM)
  @ApiResponse({ status: 200, description: 'Presigned download URL generated' })
  @ApiResponse(NOT_FOUND)
  @ApiResponse({ status: 410, description: 'Attachment expired' })
  async getAttachment(
    @Param('id') id: string,
    @Res({ passthrough: true }) res: Response,
    @Req() req: Request,
    @Query('download') download?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<AttachmentDownloadResult | StreamableFile | void> {
    if (download === '1' || download === 'true') {
      const file = await this.noticesService.getAttachmentStream(id, viewOptions(user));
      const safeName = file.fileName.replace(/["\r\n]/g, '_');
      res.set({
        'Content-Type': file.mimeType,
        'Content-Disposition': `attachment; filename="${safeName}"; filename*=UTF-8''${encodeURIComponent(file.fileName)}`,
        'Cache-Control': 'private, no-store',
      });
      return new StreamableFile(file.buffer);
    }
    const result = await this.noticesService.getAttachmentDownload(id, viewOptions(user));
    if (req.headers.accept?.includes('text/html')) {
      return res.redirect(result.url);
    }
    return result;
  }

  @Delete(':id/attachment')
  @AllowedRoles(...AUTHOR_ROLES)
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Remove attachment from a notice (admin, or teacher for own notices)' })
  @ApiParam(ID_PARAM)
  @ApiResponse({ status: 200, description: 'Attachment deleted', type: NoticeEnvelopeDto })
  @ApiResponse(FORBIDDEN)
  @ApiResponse(NOT_FOUND)
  async deleteAttachment(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ): Promise<NoticeView> {
    return this.noticesService.deleteAttachment(id, user);
  }
}
