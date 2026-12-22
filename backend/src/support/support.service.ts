import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { AuthUser } from '../common/auth'
import { appUrl } from '../common/app-links'
import { DomainError, ValidationError } from '../common/domain-errors'
import { MailerService } from '../mail/mailer.service'
import { PrismaService } from '../prisma/prisma.service'
import { ISSUE_KINDS } from './issue-kinds'
import { samePhone, supportBrief, supportMail, type IssueReport, type OrderLookup } from './support-mail'

export { supportBrief, supportMail, type IssueReport, type OrderFacts, type OrderLookup } from './support-mail'

export const DEFAULT_SUPPORT_INBOX = 'support@jkbkdatahub.com'

/**
 * Problem reports from clients, sent to the support inbox as email.
 *
 * Email, not a table and an admin screen: the support inbox already feeds the
 * help desk, which is where tickets are assigned, answered and closed. A
 * second queue inside the app would be one more place to check and nothing
 * the help desk does not already do. (`FeedbackReport` is the in-app queue,
 * and it is for agents talking to admin about the app itself.)
 */
/**
 * What support may know about an order. Never the voucher serial or PIN, and
 * nothing about money beyond the price the customer paid.
 */
export const ORDER_FACTS_SELECT = {
  reference: true,
  productName: true,
  network: true,
  recipient: true,
  salePrice: true,
  status: true,
  refunded: true,
  buyerPhone: true,
  buyerUserId: true,
  soldByCode: true,
  soldByAgentName: true,
  createdAt: true,
  completedAt: true,
} as const

@Injectable()
export class SupportService {
  private readonly log = new Logger(SupportService.name)

  constructor(
    private readonly mailer: MailerService,
    private readonly config: ConfigService,
    private readonly prisma: PrismaService,
  ) {}

  /** SUPPORT_INBOX overrides where reports go. */
  get inbox(): string {
    return this.config.get<string>('SUPPORT_INBOX')?.trim() || DEFAULT_SUPPORT_INBOX
  }

  async report(input: IssueReport, user?: AuthUser): Promise<{ sent: true }> {
    /**
     * The hidden field was filled in, so this is a script. Answered exactly
     * like a real report, so it learns nothing and does not adapt, and
     * nothing is sent.
     */
    if (input.website?.trim()) {
      this.log.warn('support report dropped: the hidden field was filled in')
      return { sent: true }
    }

    const lookup = await this.verifiedOrder(input, user)
    // The ticket holds only what the customer said: Desk quotes it back to them in every reply.
    const mail = supportMail(this.inbox, input, user)
    const result = await this.mailer.send(mail)

    /**
     * The one place a failed send IS the caller's problem. Everywhere else
     * mail is a side effect and must not fail the thing that triggered it;
     * here the email is the whole request, and telling somebody their report
     * was sent when it was not leaves them waiting on a reply that will never
     * come. The mailer has already written the unsent report to the log.
     */
    if (!result.sent) {
      throw new DomainError(
        'SUPPORT_NOT_SENT',
        `We could not send your report just now. Please try again in a few minutes, or email ${this.inbox} directly.`,
        503,
      )
    }

    this.log.log(`support report (${input.kind}) from ${input.phone} sent to ${this.inbox}`)

    // The team's working copy, then the staff brief. The report is already with
    // support, so nothing from here on may fail the request.
    try {
      const assignee = await this.nextOnDuty()
      const ticket = await this.createTicket(input, user, lookup, assignee)
      const recipients = assignee ? [assignee.email] : this.briefRecipients
      if (recipients.length === 0) {
        this.log.warn('nobody is on support duty and SUPPORT_BRIEF_TO is not set, so no staff brief was sent')
      }
      for (const to of recipients) {
        const brief = supportBrief(to, input, user, {
          lookup,
          assignedTo: assignee?.name,
          deskLink: ticket ? appUrl(this.config, `/desk/${ticket.id}`) : undefined,
        })
        await this.mailer.send(brief).catch((error: unknown) => this.log.warn(`staff brief to ${to} failed: ${String(error)}`))
      }
    } catch (error) {
      this.log.warn(`staff brief not sent: ${String(error)}`)
    }
    return { sent: true }
  }

  /** The team's own copy of the report. A failure is logged, never shown to the customer. */
  private async createTicket(
    input: IssueReport,
    user: AuthUser | undefined,
    lookup: OrderLookup,
    assignee: { id: string } | null,
  ) {
    try {
      return await this.prisma.supportTicket.create({
        data: {
          kind: input.kind,
          name: input.name.trim(),
          phone: input.phone,
          email: input.email?.trim() || null,
          message: input.message.trim(),
          reference: input.reference?.trim().toUpperCase() || null,
          verifiedBy: lookup.state === 'found' ? lookup.verifiedBy : null,
          shop: input.shop ?? null,
          reporterUserId: user?.id ?? null,
          ...(assignee ? { assignedToId: assignee.id, assignedAt: new Date() } : {}),
        },
        select: { id: true },
      })
    } catch (error) {
      this.log.error(`could not save the support ticket: ${String(error)}`)
      return null
    }
  }

  /**
   * The next person on duty, in turn: whoever has waited longest since they
   * were last handed a report (never handed one counts as longest). Marked
   * handed at once, so the next report goes to the next person.
   */
  async nextOnDuty(): Promise<{ id: string; name: string; email: string } | null> {
    const person = await this.prisma.user.findFirst({
      where: { role: { in: ['support', 'admin', 'superadmin'] }, status: 'active', supportOnDuty: true },
      orderBy: [{ supportLastAssignedAt: { sort: 'asc', nulls: 'first' } }, { name: 'asc' }],
      select: { id: true, name: true, email: true },
    })
    if (!person) return null
    await this.prisma.user.update({ where: { id: person.id }, data: { supportLastAssignedAt: new Date() } })
    return person
  }

  /** Whether the caller is on duty, and who is, for the switch on the admin screen. */
  async duty(user: AuthUser): Promise<{ onDuty: boolean; team: { name: string }[] }> {
    const [me, team] = await Promise.all([
      this.prisma.user.findUnique({ where: { id: user.id }, select: { supportOnDuty: true } }),
      this.prisma.user.findMany({
        where: { role: { in: ['support', 'admin', 'superadmin'] }, status: 'active', supportOnDuty: true },
        orderBy: { name: 'asc' },
        select: { name: true },
      }),
    ])
    return { onDuty: me?.supportOnDuty ?? false, team }
  }

  async setDuty(user: AuthUser, onDuty: boolean) {
    await this.prisma.user.update({ where: { id: user.id }, data: { supportOnDuty: onDuty } })
    return this.duty(user)
  }

  /** SUPPORT_BRIEF_TO, comma separated: only used when nobody is on duty. Never the help desk address. */
  get briefRecipients(): string[] {
    return (this.config.get<string>('SUPPORT_BRIEF_TO') ?? '')
      .split(',')
      .map((v) => v.trim())
      .filter((v) => v && v.toLowerCase() !== this.inbox.toLowerCase())
  }

  /**
   * The order the client named, checked against who is reporting it, or a
   * refusal. Nothing is emailed for a reference that does not check out.
   *
   * The rule is the Track page's: the reference together with the buyer's
   * number, or the number the bundle was sent to, compared on the last nine
   * digits. A signed-in agent may also report an order they sold, and an
   * account an order it bought, because their number is rarely the buyer's.
   *
   * One message for "no such order" and "not your order", on purpose. Telling
   * them apart would let anyone with a guessed reference confirm it is real.
   * Order details are never sent back to the caller, only used for the email.
   *
   * Only what support needs is read, never the voucher serial or PIN.
   */
  private async verifiedOrder(input: IssueReport, user?: AuthUser): Promise<OrderLookup> {
    const ref = input.reference?.trim().toUpperCase()
    if (!ref) {
      if (ISSUE_KINDS[input.kind].orderRequired) {
        throw new ValidationError('We need the order reference to look into this. It is on your receipt.')
      }
      return { state: 'none' }
    }

    let order
    try {
      order = await this.prisma.order.findUnique({ where: { reference: ref }, select: ORDER_FACTS_SELECT })
    } catch (error) {
      // Fail closed. An email naming an order nobody could check is what this
      // exists to prevent, and a retry in a minute costs the client little.
      this.log.warn(`support report: could not check ${ref}: ${String((error as Error)?.message ?? error)}`)
      throw new DomainError('SUPPORT_CHECK_FAILED', 'We could not check that order just now. Please try again in a few minutes.', 503)
    }

    const verifiedBy =
      order && (samePhone(input.phone, order.buyerPhone) || samePhone(input.phone, order.recipient))
        ? ('phone' as const)
        : order && user?.referralCode && order.soldByCode === user.referralCode
          ? ('seller' as const)
          : order && user?.id && order.buyerUserId === user.id
            ? ('account' as const)
            : null

    if (!order || !verifiedBy) {
      throw new DomainError(
        'ORDER_NOT_MATCHED',
        'We could not match that reference to this phone number. Check the reference on your receipt, and use the number you bought with or the number the bundle was sent to. ' +
          `Still stuck? Email ${this.inbox}.`,
        404,
      )
    }

    return { state: 'found', order, verifiedBy }
  }
}
