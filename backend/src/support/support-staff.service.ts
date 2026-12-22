import { Injectable } from '@nestjs/common'
import { PrismaService } from '../prisma/prisma.service'
import { NotFoundError } from '../common/domain-errors'
import { TeamService } from '../auth/team.service'

/**
 * The support team's accounts, managed by an admin.
 *
 * Wraps `TeamService` so an admin (the business owner) can add people to the
 * support team without being a superadmin, but only ever support accounts:
 * every action first checks the target really is one, so this cannot be used
 * to suspend an admin or hand out a login for one.
 */
@Injectable()
export class SupportStaffService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly team: TeamService,
  ) {}

  async list() {
    const rows = await this.prisma.user.findMany({
      where: { role: 'support' },
      orderBy: { joinedAt: 'asc' },
      select: { id: true, name: true, email: true, phone: true, status: true, passwordHash: true, supportOnDuty: true },
    })
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      email: r.email,
      phone: r.phone,
      status: r.status,
      onDuty: r.supportOnDuty,
      pendingSetup: !r.passwordHash,
    }))
  }

  create(input: { name: string; email: string; phone: string; confirmExisting?: boolean }, invitedBy: string) {
    return this.team.createAdmin(input, invitedBy, 'support')
  }

  async resendLink(id: string) {
    await this.mustBeSupport(id)
    return this.team.resendLink(id)
  }

  async setStatus(id: string, status: 'active' | 'suspended', actingId: string) {
    await this.mustBeSupport(id)
    return this.team.setStatus(id, status, actingId)
  }

  private async mustBeSupport(id: string) {
    const user = await this.prisma.user.findUnique({ where: { id }, select: { role: true } })
    if (user?.role !== 'support') throw new NotFoundError('We could not find that support account.')
  }
}
