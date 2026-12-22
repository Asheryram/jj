import { Injectable } from '@nestjs/common'
import type { Prisma, TicketStatus } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '../common/domain-errors'
import { isAdminRole, type AuthUser } from '../common/auth'
import { ISSUE_KINDS, type IssueKind } from './issue-kinds'
import { ORDER_FACTS_SELECT } from './support.service'

export type InboxView = 'open' | 'mine' | 'unassigned' | 'resolved' | 'all'

/**
 * The support team's inbox: who is handling which report, and what has been
 * done about it.
 *
 * Who sees what. An admin sees every report. A support person sees the ones
 * assigned to them and the ones nobody has taken yet, and a report somebody
 * else holds answers "not found", so it neither leaks nor invites poking at
 * ids. Changing a report (status, reassigning) belongs to whoever holds it,
 * or an admin; anyone who can see a report may add a note.
 *
 * Nothing here reaches money. The order a report names is read live through
 * `ORDER_FACTS_SELECT`, which has no voucher serial or PIN.
 */
@Injectable()
export class SupportInboxService {
  constructor(private readonly prisma: PrismaService) {}

  /** What this person is allowed to see, as a query filter. */
  private visibleTo(user: AuthUser): Prisma.SupportTicketWhereInput {
    return isAdminRole(user.role) ? {} : { OR: [{ assignedToId: user.id }, { assignedToId: null }] }
  }

  async list(user: AuthUser, view: InboxView = 'open') {
    const where: Prisma.SupportTicketWhereInput = { AND: [this.visibleTo(user)] }
    const and = where.AND as Prisma.SupportTicketWhereInput[]
    if (view === 'open') and.push({ status: { not: 'resolved' } })
    if (view === 'mine') and.push({ assignedToId: user.id, status: { not: 'resolved' } })
    if (view === 'unassigned') and.push({ assignedToId: null, status: { not: 'resolved' } })
    if (view === 'resolved') and.push({ status: 'resolved' })

    const [rows, counts] = await Promise.all([
      this.prisma.supportTicket.findMany({
        where,
        orderBy: view === 'resolved' ? { resolvedAt: 'desc' } : { createdAt: 'desc' },
        take: 100,
      }),
      Promise.all(
        (['open', 'mine', 'unassigned'] as const).map((v) =>
          this.prisma.supportTicket.count({
            where: {
              AND: [
                this.visibleTo(user),
                v === 'open'
                  ? { status: { not: 'resolved' } }
                  : v === 'mine'
                    ? { assignedToId: user.id, status: { not: 'resolved' } }
                    : { assignedToId: null, status: { not: 'resolved' } },
              ],
            },
          }),
        ),
      ),
    ])
    const names = await this.names(rows.map((r) => r.assignedToId))

    return {
      counts: { open: counts[0], mine: counts[1], unassigned: counts[2] },
      tickets: rows.map((t) => ({
        id: t.id,
        number: t.number,
        kind: t.kind,
        kindLabel: ISSUE_KINDS[t.kind as IssueKind]?.label ?? t.kind,
        name: t.name,
        phone: t.phone,
        reference: t.reference,
        preview: t.message.length > 140 ? `${t.message.slice(0, 140)}…` : t.message,
        status: t.status,
        assignedTo: t.assignedToId ? (names.get(t.assignedToId) ?? 'Someone') : null,
        mine: t.assignedToId === user.id,
        createdAt: t.createdAt.toISOString(),
      })),
    }
  }

  async get(user: AuthUser, id: string) {
    const ticket = await this.find(user, id)
    const notes = await this.prisma.supportNote.findMany({ where: { ticketId: id }, orderBy: { createdAt: 'asc' } })
    const names = await this.names([ticket.assignedToId, ticket.resolvedById, ...notes.map((n) => n.authorId)])

    // Read live, so it is the order as it stands now and not as it was when reported.
    const order = ticket.reference
      ? await this.prisma.order.findUnique({ where: { reference: ticket.reference }, select: ORDER_FACTS_SELECT })
      : null

    return {
      id: ticket.id,
      number: ticket.number,
      kind: ticket.kind,
      kindLabel: ISSUE_KINDS[ticket.kind as IssueKind]?.label ?? ticket.kind,
      name: ticket.name,
      phone: ticket.phone,
      email: ticket.email,
      message: ticket.message,
      reference: ticket.reference,
      verifiedBy: ticket.verifiedBy,
      shop: ticket.shop,
      signedIn: Boolean(ticket.reporterUserId),
      status: ticket.status,
      assignedTo: ticket.assignedToId ? (names.get(ticket.assignedToId) ?? 'Someone') : null,
      mine: ticket.assignedToId === user.id,
      /** Whether this person may change it, not just read it. */
      canAct: isAdminRole(user.role) || ticket.assignedToId === user.id,
      resolvedBy: ticket.resolvedById ? (names.get(ticket.resolvedById) ?? null) : null,
      resolvedAt: ticket.resolvedAt?.toISOString() ?? null,
      createdAt: ticket.createdAt.toISOString(),
      order: order
        ? {
            reference: order.reference,
            productName: order.productName,
            network: order.network,
            recipient: order.recipient,
            buyerPhone: order.buyerPhone,
            salePrice: order.salePrice,
            status: order.status,
            refunded: order.refunded,
            soldBy: order.soldByAgentName,
            createdAt: order.createdAt.toISOString(),
            completedAt: order.completedAt?.toISOString() ?? null,
          }
        : null,
      notes: notes.map((n) => ({
        id: n.id,
        body: n.body,
        system: n.system,
        author: n.system ? null : (names.get(n.authorId) ?? 'Someone'),
        createdAt: n.createdAt.toISOString(),
      })),
    }
  }

  /** Take an unassigned report. Two people tapping at once: the second is told. */
  async claim(user: AuthUser, id: string) {
    await this.find(user, id)
    const result = await this.prisma.supportTicket.updateMany({
      where: { id, assignedToId: null, status: { not: 'resolved' } },
      data: { assignedToId: user.id, assignedAt: new Date(), status: 'working' },
    })
    if (result.count === 0) {
      throw new ConflictError('TICKET_TAKEN', 'Somebody has already taken this one, or it is resolved.')
    }
    await this.note(id, user.id, 'Took this report.', true)
    return this.get(user, id)
  }

  async setStatus(user: AuthUser, id: string, status: TicketStatus) {
    const ticket = await this.find(user, id)
    this.mustHold(user, ticket)
    if (ticket.status === status) return this.get(user, id)

    await this.prisma.supportTicket.update({
      where: { id },
      data: {
        status,
        resolvedAt: status === 'resolved' ? new Date() : null,
        resolvedById: status === 'resolved' ? user.id : null,
      },
    })
    await this.note(id, user.id, status === 'resolved' ? 'Marked resolved.' : status === 'working' ? 'Reopened, working on it.' : 'Set back to new.', true)
    return this.get(user, id)
  }

  async addNote(user: AuthUser, id: string, body: string) {
    await this.find(user, id)
    const text = body.trim()
    if (!text) throw new ValidationError('Write something first.')
    await this.note(id, user.id, text.slice(0, 2000), false)
    return this.get(user, id)
  }

  /** Admins only: hand a report to a particular person on the team. */
  async assign(user: AuthUser, id: string, assigneeId: string | null) {
    if (!isAdminRole(user.role)) throw new ForbiddenError('Only an admin can hand a report to someone.')
    await this.find(user, id)
    let name = 'nobody'
    if (assigneeId) {
      const person = await this.prisma.user.findFirst({
        where: { id: assigneeId, role: { in: ['support', 'admin', 'superadmin'] }, status: 'active' },
        select: { name: true },
      })
      if (!person) throw new ValidationError('That person is not on the support team.')
      name = person.name
    }
    await this.prisma.supportTicket.update({
      where: { id },
      data: { assignedToId: assigneeId, assignedAt: assigneeId ? new Date() : null },
    })
    await this.note(id, user.id, assigneeId ? `Handed to ${name}.` : 'Put back in the unassigned list.', true)
    return this.get(user, id)
  }

  // ── internals ────────────────────────────────────────────────────────

  /** A report this person may see, or "not found": never a hint that it exists. */
  private async find(user: AuthUser, id: string) {
    const ticket = await this.prisma.supportTicket.findFirst({ where: { AND: [{ id }, this.visibleTo(user)] } })
    if (!ticket) throw new NotFoundError('We could not find that report.')
    return ticket
  }

  private mustHold(user: AuthUser, ticket: { assignedToId: string | null }) {
    if (isAdminRole(user.role) || ticket.assignedToId === user.id) return
    throw new ForbiddenError(
      ticket.assignedToId ? 'Somebody else is handling this report.' : 'Take this report first, then you can change it.',
    )
  }

  private note(ticketId: string, authorId: string, body: string, system: boolean) {
    return this.prisma.supportNote.create({ data: { ticketId, authorId, body, system } })
  }

  private async names(ids: (string | null)[]): Promise<Map<string, string>> {
    const wanted = [...new Set(ids.filter((v): v is string => Boolean(v)))]
    if (wanted.length === 0) return new Map()
    const rows = await this.prisma.user.findMany({ where: { id: { in: wanted } }, select: { id: true, name: true } })
    return new Map(rows.map((r) => [r.id, r.name]))
  }
}
