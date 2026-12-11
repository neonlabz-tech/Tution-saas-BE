import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Inject,
  ForbiddenException,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import type { Response } from 'express';
import { FileInterceptor } from '@nestjs/platform-express';
import { IsNotEmpty, IsOptional, IsString } from 'class-validator';
import { CurrentUser, type AuthenticatedUser } from '../decorators/current-user.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { AllowedRoles } from '../decorators/roles.decorator.js';
import { Role } from '../enums/role.enum.js';
import {
  StorageService,
  type UploadResult,
  type UploadedImageFile,
} from './storage.service.js';

class UploadBase64Dto {
  @IsString()
  @IsNotEmpty()
  base64!: string;

  @IsOptional()
  @IsString()
  folder?: string;

  @IsOptional()
  @IsString()
  prefix?: string;
}

@Controller('storage')
@AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
export class StorageController {
  constructor(
    @Inject(StorageService) private readonly storageService: StorageService,
  ) {}

  @Post('upload')
  @UseInterceptors(
    FileInterceptor('file', {
      limits: {
        fileSize: 10 * 1024 * 1024, // 10 MB max
      },
    }),
  )
  async uploadFile(
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFile() file: UploadedImageFile,
    @Body('folder') folder?: string,
  ): Promise<UploadResult> {
    if (!file) {
      throw new BadRequestException('File is required');
    }
    return this.storageService.uploadFile(file, this.uploadFolder(user, folder));
  }

  @Post('upload-base64')
  async uploadBase64(@CurrentUser() user: AuthenticatedUser, @Body() dto: UploadBase64Dto): Promise<UploadResult> {
    if (!dto.base64) {
      throw new BadRequestException('base64 string is required');
    }
    return this.storageService.uploadBase64(
      dto.base64,
      this.uploadFolder(user, dto.folder),
      dto.prefix || 'image',
    );
  }

  private ownerPrefix(user: AuthenticatedUser): string {
    return 'user-uploads/' + Buffer.from(user.sub).toString('base64url') + '/';
  }

  private uploadFolder(user: AuthenticatedUser, folder = 'uploads'): string {
    if (typeof folder !== 'string' || !/^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/.test(folder)) {
      throw new BadRequestException('Invalid storage folder');
    }
    return this.ownerPrefix(user) + folder;
  }

  @Public()
  @Get('public')
  async getPublicFile(
    @Query('key') key: string,
    @Res() res: Response,
  ): Promise<void> {
    if (typeof key !== 'string' || !key) {
      throw new BadRequestException('Storage key is required');
    }
    const { body, contentType } = await this.storageService.getPublicObject(key);
    res.setHeader('Content-Type', contentType);
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(body);
  }

  @Delete()
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER)
  async deleteFile(@CurrentUser() user: AuthenticatedUser, @Query('key') key: string) {
    if (typeof key !== 'string' || !key) {
      throw new BadRequestException('key query parameter is required');
    }
    const objectKey = this.storageService.getObjectKey(key);
    if (user.role === Role.TEACHER && !objectKey.startsWith(this.ownerPrefix(user))) {
      throw new ForbiddenException('Storage object is outside your upload scope');
    }
    const success = await this.storageService.deleteFile(objectKey);
    return { success, message: success ? 'File deleted' : 'File not found' };
  }
}
