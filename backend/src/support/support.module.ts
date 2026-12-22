import { Module } from '@nestjs/common'
import { AuthModule } from '../auth/auth.module'
import { SupportController } from './support.controller'
import { SupportInboxController, SupportStaffController } from './support-inbox.controller'
import { SupportInboxService } from './support-inbox.service'
import { SupportService } from './support.service'
import { SupportStaffService } from './support-staff.service'

@Module({
  imports: [AuthModule],
  controllers: [SupportController, SupportInboxController, SupportStaffController],
  providers: [SupportService, SupportInboxService, SupportStaffService],
})
export class SupportModule {}
