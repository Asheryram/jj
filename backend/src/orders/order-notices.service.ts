import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import type { Order } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { MailerService } from '../mail/mailer.service'
import { orderNoticeMail, type OrderNoticeKind } from '../mail/templates'

const SWEEP_MS = 60_000
/** Orders older than this are never mailed about, a notice days late is worse than none. */
const WINDOW_MS = 3 * 86_400_000

/**
 * The three emails a buyer who left an address gets: received, delivered,
 * refund sent.
 *
 * ── Why a sweep, not a call from the money paths ─────────────────────────────
 *
 * Payment confirmation, settlement and refunds are the most carefully guarded
 * code in the app, each inside a transaction with races already worked out. A
 * mail call dropped into any of them is one more thing that can throw, stall or
 * double-fire next to money. So none of them knows this exists. Every minute
 * this looks at orders that carry an address and sends whichever notice their
 * *current state* says is owed. The cost is up to a minute of delay; the gain is
 * that no mail problem can ever touch a payment, a delivery or a refund.
 *
 * ── Once each ────────────────────────────────────────────────────────────────
 *
 * A notice is claimed with a conditional update (`columnX IS NULL` → now) before
 * it is sent, the same claim-then-act used elsewhere. Two instances or two
 * sweeps cannot both win it. A failed send keeps its claim and records why in
 * `emailFailure`: at most once, no retry loop at a mistyped address.
 */
@Injectable()
export class OrderNoticesService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(OrderNoticesService.name)
  private timer: NodeJS.Timeout | null = null
  private running = false

  constructor(
    private readonly prisma: PrismaService,
    private readonly mailer: MailerService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.sweep().catch((error) => this.log.error(`order notice sweep failed: ${String(error)}`))
    }, SWEEP_MS)
    this.timer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
  }

  /** The notice this order owes right now, or null. */
  static owed(order: Pick<Order, 'status' | 'refunded' | 'buyerEmail' | 'emailReceivedAt' | 'emailDeliveredAt' | 'emailRefundedAt'>): OrderNoticeKind | 'skip-received' | null {
    if (!order.buyerEmail) return null
    if (order.refunded && !order.emailRefundedAt) return 'refunded'
    if (order.status === 'completed' && !order.emailDeliveredAt) return 'delivered'
    // Paid and moving, not yet delivered. Unpaid and failed orders get nothing.
    if (!order.emailReceivedAt && order.status !== 'awaiting_payment' && order.status !== 'failed' && order.status !== 'completed') {
      return 'received'
    }
    // Delivered before "received" was ever sent: delivery already says everything.
    if (!order.emailReceivedAt && order.status === 'completed') return 'skip-received'
    return null
  }

  async sweep(): Promise<number> {
    if (this.running) return 0
    this.running = true
    try {
      const since = new Date(Date.now() - WINDOW_MS)
      const rows = await this.prisma.order.findMany({
        where: {
          buyerEmail: { not: null },
          createdAt: { gte: since },
          OR: [
            { emailReceivedAt: null, status: { notIn: ['awaiting_payment', 'failed'] } },
            { emailDeliveredAt: null, status: 'completed' },
            { emailRefundedAt: null, refunded: true },
          ],
        },
        take: 200,
      })
      let sent = 0
      for (const row of rows) {
        if (await this.notify(row)) sent += 1
      }
      return sent
    } finally {
      this.running = false
    }
  }

  /** Sends every notice this order currently owes. True if anything was mailed. */
  async notify(order: Order): Promise<boolean> {
    let mailed = false
    // At most the order's two pending notices (e.g. skip-received then delivered).
    for (let step = 0; step < 3; step += 1) {
      const fresh = step === 0 ? order : await this.prisma.order.findUnique({ where: { id: order.id } })
      if (!fresh) return mailed
      const kind = OrderNoticesService.owed(fresh)
      if (!kind) return mailed

      const column =
        kind === 'received' || kind === 'skip-received'
          ? 'emailReceivedAt'
          : kind === 'delivered'
            ? 'emailDeliveredAt'
            : 'emailRefundedAt'

      const claim = await this.prisma.order.updateMany({
        where: { id: fresh.id, [column]: null },
        data: { [column]: new Date() },
      })
      if (claim.count === 0) continue // someone else sent it
      if (kind === 'skip-received') continue

      await this.send(fresh, kind)
      mailed = true
    }
    return mailed
  }

  private async send(order: Order, kind: OrderNoticeKind): Promise<void> {
    try {
      const branding = await this.prisma.branding.findFirst({ where: { userId: null } })
      const refund = kind === 'refunded' ? await this.prisma.refundRequest.findUnique({ where: { orderId: order.id }, select: { amount: true } }) : null
      const mail = orderNoticeMail({
        kind,
        to: order.buyerEmail as string,
        shopName: branding?.shopName ?? 'JamesDataConsult',
        reference: order.reference,
        productName: order.productName,
        recipient: order.recipient,
        amount: refund?.amount ?? order.salePrice,
      })
      const result = await this.mailer.send(mail)
      if (!result.sent) await this.fail(order.id, kind, result.reason ?? 'not sent')
    } catch (error) {
      await this.fail(order.id, kind, String(error))
    }
  }

  private async fail(orderId: string, kind: OrderNoticeKind, reason: string): Promise<void> {
    this.log.warn(`order ${orderId}: ${kind} notice not sent: ${reason}`)
    await this.prisma.order.update({ where: { id: orderId }, data: { emailFailure: `${kind}: ${reason}`.slice(0, 300) } }).catch(() => undefined)
  }
}
