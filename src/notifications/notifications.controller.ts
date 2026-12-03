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
} from '@nestjs/common';
import {
  type AuthenticatedUser,
  CurrentUser,
} from '../decorators/current-user.decorator.js';
import { AllowedRoles } from '../decorators/roles.decorator.js';
import { Public } from '../decorators/public.decorator.js';
import { Role } from '../enums/role.enum.js';
import { CreateNotificationDto } from './dto/create-notification.dto.js';
import { NotificationsService } from './notifications.service.js';

@Controller('notifications')
export class NotificationsController {
  constructor(
    @Inject(NotificationsService)
    private readonly notificationsService: NotificationsService,
  ) {}

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Get()
  getNotifications(@CurrentUser() user?: AuthenticatedUser) {
    return user
      ? this.notificationsService.getNotifications(user)
      : this.notificationsService.getNotifications();
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Get('unread-count')
  getUnreadCount(@CurrentUser() user?: AuthenticatedUser) {
    return user
      ? this.notificationsService.getUnreadCount(user)
      : this.notificationsService.getUnreadCount();
  }

  @Post()
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER)
  @HttpCode(HttpStatus.CREATED)
  create(@Body() dto: CreateNotificationDto) {
    return this.notificationsService.create(dto);
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Patch('read-all')
  markAllAsRead(@CurrentUser() user?: AuthenticatedUser) {
    return user
      ? this.notificationsService.markAllAsRead(user)
      : this.notificationsService.markAllAsRead();
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Patch(':id/read')
  markAsRead(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return user
      ? this.notificationsService.markAsRead(id, user)
      : this.notificationsService.markAsRead(id);
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Patch(':id/unread')
  markAsUnread(
    @Param('id') id: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    return user
      ? this.notificationsService.markAsUnread(id, user)
      : this.notificationsService.markAsUnread(id);
  }

  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN, Role.TEACHER, Role.STUDENT)
  @Delete('clear-read')
  clearRead(@CurrentUser() user?: AuthenticatedUser) {
    return user
      ? this.notificationsService.clearRead(user)
      : this.notificationsService.clearRead();
  }

  @Delete(':id')
  @AllowedRoles(Role.ADMIN, Role.SUPER_ADMIN)
  remove(@Param('id') id: string) {
    return this.notificationsService.remove(id);
  }
}
