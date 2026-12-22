import { Body, Controller, Get, Put, Post, UseGuards } from '@nestjs/common'
import { ApiTags } from '@nestjs/swagger'
import { Throttle } from '@nestjs/throttler'
import { IsBoolean, IsEmail, IsIn, IsOptional, IsString, Matches, MaxLength, MinLength } from 'class-validator'
import { CurrentUser, Roles, type AuthUser } from '../common/auth'
import { LoginThrottleGuard } from '../auth/login-throttle.guard'
import { ISSUE_KIND_KEYS, type IssueKind } from './issue-kinds'
import { SupportService } from './support.service'

export class ReportIssueDto {
  @IsIn(ISSUE_KIND_KEYS, { message: 'Choose what the problem is about.' })
  kind!: IssueKind

  @IsString()
  @MinLength(2, { message: 'Tell us your name.' })
  @MaxLength(80)
  name!: string

  @Matches(/^0\d{9}$/, { message: 'A Ghana number needs 10 digits.' })
  phone!: string

  /** Optional: plenty of buyers have a phone number and no email address. */
  @IsOptional()
  @IsEmail({}, { message: 'That email address does not look right.' })
  @MaxLength(120)
  email?: string

  /** Letters, digits and dashes only: it goes into the email's subject line. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9-]{4,40}$/, { message: 'That order reference does not look right.' })
  reference?: string

  @IsString()
  @MinLength(10, { message: 'Tell us a little more about what happened.' })
  @MaxLength(2000, { message: 'Keep it under 2000 characters.' })
  message!: string

  /** The agent's shop the client was in, if any, so support knows whose customer this is. */
  @IsOptional()
  @Matches(/^[A-Za-z0-9_-]{1,40}$/)
  shop?: string

  /**
   * A field no person ever sees or fills in. A script that fills in every
   * input gives itself away here. See `SupportService.report`.
   */
  @IsOptional()
  @IsString()
  @MaxLength(200)
  website?: string
}

export class DutyDto {
  @IsBoolean()
  onDuty!: boolean
}

/** A client's problem report, emailed to the support inbox. */
@ApiTags('support')
@Controller('support')
export class SupportController {
  constructor(private readonly support: SupportService) {}

  /**
   * Public on purpose: the people most likely to need this are guest buyers,
   * who have no account (FR-4.8). A signed-in caller is still recognised and
   * their account is named in the email.
   *
   * Tightly rate-limited per IP, because every accepted call is an email into
   * the help desk. Nobody honest files more than a few reports in a quarter
   * of an hour.
   */
  @Post('report')
  @UseGuards(LoginThrottleGuard)
  @Throttle({ burst: { limit: 5, ttl: 60_000 }, grind: { limit: 10, ttl: 900_000 } })
  report(@Body() dto: ReportIssueDto, @CurrentUser() user: AuthUser | undefined) {
    return this.support.report(dto, user)
  }

  /** Whether the caller is taking support reports, and who else is. */
  @Get('duty')
  @Roles('support', 'admin')
  duty(@CurrentUser() user: AuthUser) {
    return this.support.duty(user)
  }

  /** Go on or off support duty. Reports take turns between everyone on duty. */
  @Put('duty')
  @Roles('support', 'admin')
  setDuty(@Body() dto: DutyDto, @CurrentUser() user: AuthUser) {
    return this.support.setDuty(user, dto.onDuty)
  }
}
