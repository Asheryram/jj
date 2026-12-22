import { Body, Controller, Get, Param, Patch, Post, Query } from '@nestjs/common'
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger'
import { IsIn, IsOptional, IsString, MaxLength } from 'class-validator'
import { CurrentUser, Roles, type AuthUser } from '../common/auth'
import { SupportInboxService, type InboxView } from './support-inbox.service'
import { SupportStaffService } from './support-staff.service'
import { CreateAdminDto } from '../auth/auth.controller'

const VIEWS = ['open', 'mine', 'unassigned', 'resolved', 'all']

export class SetTicketStatusDto {
  @IsIn(['new', 'working', 'resolved'])
  status!: 'new' | 'working' | 'resolved'
}

export class TicketNoteDto {
  @IsString()
  @MaxLength(2000)
  body!: string
}

export class AssignTicketDto {
  /** null puts it back in the unassigned list. */
  @IsOptional()
  @IsString()
  userId?: string | null
}

/** The support team's inbox. Support staff and admins; nobody else. */
@ApiTags('support')
@ApiBearerAuth()
@Controller('support/inbox')
@Roles('support', 'admin')
export class SupportInboxController {
  constructor(private readonly inbox: SupportInboxService) {}

  @Get()
  list(@CurrentUser() user: AuthUser, @Query('view') view?: string) {
    return this.inbox.list(user, (VIEWS.includes(view ?? '') ? view : 'open') as InboxView)
  }

  @Get(':id')
  get(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.inbox.get(user, id)
  }

  @Post(':id/claim')
  claim(@CurrentUser() user: AuthUser, @Param('id') id: string) {
    return this.inbox.claim(user, id)
  }

  @Patch(':id/status')
  status(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: SetTicketStatusDto) {
    return this.inbox.setStatus(user, id, dto.status)
  }

  @Post(':id/notes')
  note(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: TicketNoteDto) {
    return this.inbox.addNote(user, id, dto.body)
  }

  @Post(':id/assign')
  assign(@CurrentUser() user: AuthUser, @Param('id') id: string, @Body() dto: AssignTicketDto) {
    return this.inbox.assign(user, id, dto.userId ?? null)
  }
}

/** Who is on the support team. Admins create and manage the accounts. */
@ApiTags('support')
@ApiBearerAuth()
@Controller('support/staff')
export class SupportStaffController {
  constructor(private readonly staff: SupportStaffService) {}

  @Get()
  @Roles('support', 'admin')
  list() {
    return this.staff.list()
  }

  /** A new support account. Returns the one-time link they set their own password with. */
  @Post()
  @Roles('admin')
  create(@Body() dto: CreateAdminDto, @CurrentUser() user: AuthUser) {
    return this.staff.create(dto, user.name)
  }

  @Post(':id/link')
  @Roles('admin')
  link(@Param('id') id: string) {
    return this.staff.resendLink(id)
  }

  @Post(':id/suspend')
  @Roles('admin')
  suspend(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.staff.setStatus(id, 'suspended', user.id)
  }

  @Post(':id/restore')
  @Roles('admin')
  restore(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    return this.staff.setStatus(id, 'active', user.id)
  }
}
