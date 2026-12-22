import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { DomainMode } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { PaystackClient } from '../payments/paystack.client'
import { MailerService } from '../mail/mailer.service'
import { escape, wrap } from '../mail/templates'
import { appUrl } from '../common/app-links'
import { ConflictError, NotFoundError, ValidationError } from '../common/domain-errors'
import { DomainsService, GRACE_PERIOD_DAYS, addInterval } from './domains.service'

/** Twice a day: a domain renewal is slow-moving, it does not need per-minute watching. */
const SWEEP_INTERVAL_MS = 12 * 60 * 60_000

/** Every 6 hours, see `checkPendingGoLive`. Independent of `SWEEP_INTERVAL_MS`, a different concern on its own clock. */
const GO_LIVE_CHECK_INTERVAL_MS = 6 * 60 * 60_000

/** How many domains one go-live pass looks at, so a backlog is worked through over several passes, not one long one. */
const GO_LIVE_BATCH = 40

/** How long a request is checked for its ownership proof on its own before it is left to the agent's "Check now". */
const OWNERSHIP_WATCH_DAYS = 14

/**
 * A live domain that stops serving us waits, unbilled, for its renewal; it is
 * only switched off after being down this long. A host having a bad afternoon
 * must not cost an agent their shop address.
 */
const DOWN_LIMIT_DAYS = 7

/**
 * The recurring side of domain billing: sweeping for a cycle that has come
 * due, giving a failed one its grace window, and deactivating whatever runs
 * out that window still unpaid. `DomainsService.chargeCycle` does the actual
 * charge, in one place, whether it is called from here or from a domain's
 * first activation; this only decides when to call it and what to do once
 * grace has run out.
 */
@Injectable()
export class DomainRenewalsService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly log = new Logger(DomainRenewalsService.name)
  private timer: NodeJS.Timeout | null = null
  private goLiveTimer: NodeJS.Timeout | null = null

  constructor(
    private readonly prisma: PrismaService,
    private readonly domains: DomainsService,
    private readonly paystack: PaystackClient,
    private readonly mailer: MailerService,
    private readonly config: ConfigService,
  ) {}

  onApplicationBootstrap(): void {
    this.timer = setInterval(() => {
      void this.sweep().catch((error) => this.log.error(`domain renewal sweep failed: ${String(error)}`))
    }, SWEEP_INTERVAL_MS)
    this.timer.unref?.()

    this.goLiveTimer = setInterval(() => {
      void this.checkPendingGoLive().catch((error) =>
        this.log.error(`domain go-live check failed: ${String(error)}`),
      )
    }, GO_LIVE_CHECK_INTERVAL_MS)
    this.goLiveTimer.unref?.()
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer)
    if (this.goLiveTimer) clearInterval(this.goLiveTimer)
  }

  /**
   * Due cycles first (each may push a domain into grace), then domains whose
   * grace has actually run out, in that order: a domain should never be
   * deactivated in the same sweep its charge was first attempted, it is
   * meant to keep serving for the whole `GRACE_PERIOD_DAYS` window, not until
   * the next time this happens to run.
   */
  async sweep(): Promise<void> {
    const due = await this.prisma.customDomain.findMany({
      where: { active: true, graceEndsAt: null, nextRenewalAt: { lte: new Date() } },
      include: { user: { select: { name: true, email: true } } },
    })
    for (const row of due) {
      // Never bill for a domain that is not actually serving us. The renewal
      // just waits (it keeps coming back every sweep) and the next cycle starts
      // from whenever it is charged, so the days it was down are not billed.
      const seen = await this.domains.recheckServing(row)
      if (!seen.ok) {
        const downFor = seen.downSince ? Date.now() - seen.downSince.getTime() : 0
        if (downFor > DOWN_LIMIT_DAYS * 86_400_000) {
          await this.prisma.customDomain.update({ where: { id: row.id }, data: { active: false } })
          this.log.warn(`domain ${row.id} (${row.domain}) deactivated, it has not served us for ${DOWN_LIMIT_DAYS} days`)
          await this.alertDown(row.domain, row.user.name, row.user.email)
        } else {
          this.log.warn(`domain ${row.id} (${row.domain}) renewal held, it is not serving us`)
        }
        continue
      }

      const result = await this.domains.chargeCycle(row.id)
      if (!result.ok) {
        this.log.warn(`domain ${row.id} (${row.domain}) renewal failed, entering grace`)
        await this.alertGrace(row.domain, row.user.name, row.user.email)
      }
    }

    const expired = await this.prisma.customDomain.findMany({
      where: { active: true, graceEndsAt: { lte: new Date() } },
      include: { user: { select: { name: true, email: true } } },
    })
    for (const row of expired) {
      await this.prisma.customDomain.update({ where: { id: row.id }, data: { active: false } })
      this.log.warn(`domain ${row.id} (${row.domain}) deactivated, grace period ran out unpaid`)
      await this.alertDeactivated(row.domain, row.user.name, row.user.email)
    }
  }

  /**
   * The automatic half of getting a domain live, every few hours:
   *
   *  1. a custom domain whose ownership is not proven yet gets its TXT record
   *     looked for, so an agent who adds the record and walks away does not
   *     have to come back and press anything;
   *  2. an approved, proven domain that is not live yet goes through the one
   *     activation gate (`DomainsService.tryActivate`): seen serving us, then
   *     charged and switched on together.
   *
   * What is deliberately NOT picked up here: a domain an admin suspended, and
   * one switched off for an unpaid renewal. Both used to qualify as "approved
   * but not live", so a domain suspended for abuse, or one that never paid,
   * came back by itself within hours. Those only return through an admin or
   * through the agent paying.
   *
   * One at a time: these are outbound requests to domains agents typed in, a
   * slow one must not crowd out the rest.
   */
  async checkPendingGoLive(): Promise<void> {
    const unproven = await this.prisma.customDomain.findMany({
      where: {
        mode: 'custom',
        verifiedAt: null,
        requestedAt: { gte: new Date(Date.now() - OWNERSHIP_WATCH_DAYS * 86_400_000) },
      },
      orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: GO_LIVE_BATCH,
    })
    for (const row of unproven) {
      await this.domains
        .verifyOwnership(row.id)
        .catch((error) => this.log.error(`ownership check for ${row.domain} failed: ${String(error)}`))
    }

    const pending = await this.prisma.customDomain.findMany({
      where: {
        allowed: true,
        active: false,
        graceEndsAt: null,
        suspendedAt: null,
        verifiedAt: { not: null },
      },
      include: { user: { select: { name: true, email: true } } },
      orderBy: { lastCheckedAt: { sort: 'asc', nulls: 'first' } },
      take: GO_LIVE_BATCH,
    })
    for (const row of pending) {
      try {
        const result = await this.domains.tryActivate(row.id)
        if (result.ok) {
          this.log.log(`domain ${row.id} (${row.domain}) is serving us, marked live`)
          await this.alertLive(row.domain, row.user.name, row.user.email)
        }
      } catch (error) {
        this.log.error(`domain ${row.id} (${row.domain}) could not be marked live: ${String(error)}`)
      }
    }
  }

  private async platformName(): Promise<string> {
    const branding = await this.prisma.branding.findFirst({ where: { userId: null } })
    return branding?.shopName ?? 'JamesDataConsult'
  }

  /** Sent once, when a domain first goes live: it was just charged, the agent should hear of it. */
  async alertLive(domain: string, agentName: string, email: string): Promise<void> {
    const shopName = await this.platformName()
    const link = appUrl(this.config, '/app/shop-look')
    const explanation =
      `${escape(domain)} is pointed at us and now carries your shop. Its first billing period has just been ` +
      'charged to your balance, you can see the details on your dashboard.'
    const body =
      `<p style="margin:0 0 18px;font-size:15px;line-height:1.6">${explanation}</p>` +
      `<p style="margin:0"><a href="${link}" style="display:inline-block;background:#0B3B8F;color:#fff;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;text-decoration:none">Open my dashboard</a></p>`
    const html = wrap(shopName, 'Your domain is live', body, `Hello ${escape(agentName)}.`)
    const text = `${explanation}\n\nOpen my dashboard: ${link}`
    await this.mailer
      .send({ to: email, subject: `${domain} is live`, html, text })
      .catch((error) => this.log.error(`could not email ${email} that ${domain} is live: ${String(error)}`))
  }

  private async alertDown(domain: string, agentName: string, email: string): Promise<void> {
    const shopName = await this.platformName()
    const link = appUrl(this.config, '/app/shop-look')
    const explanation =
      `${escape(domain)} has not been reaching us for ${DOWN_LIMIT_DAYS} days, so we switched it off and have ` +
      'not charged you for the time it was down. If you moved or changed its DNS, point it back at us and it ' +
      'will switch itself on again; nothing else is needed.'
    const body =
      `<p style="margin:0 0 18px;font-size:15px;line-height:1.6">${explanation}</p>` +
      `<p style="margin:0"><a href="${link}" style="display:inline-block;background:#0B3B8F;color:#fff;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;text-decoration:none">See what to set up</a></p>`
    const html = wrap(shopName, 'Your domain stopped reaching us', body, `Hello ${escape(agentName)}.`)
    const text = `${explanation}\n\nSee what to set up: ${link}`
    await this.mailer
      .send({ to: email, subject: `${domain} stopped reaching us`, html, text })
      .catch((error) => this.log.error(`could not email ${email} that ${domain} went down: ${String(error)}`))
  }

  private async alertGrace(domain: string, agentName: string, email: string): Promise<void> {
    const shopName = await this.platformName()
    const link = appUrl(this.config, '/app/shop-look')
    const explanation =
      `${escape(domain)} is due for renewal and your balance couldn't cover it. It will keep working ` +
      `for ${GRACE_PERIOD_DAYS} more day${GRACE_PERIOD_DAYS === 1 ? '' : 's'}, pay from your balance or by ` +
      `Mobile Money/card before then to keep it live.`
    const body =
      `<p style="margin:0 0 18px;font-size:15px;line-height:1.6">${explanation}</p>` +
      `<p style="margin:0"><a href="${link}" style="display:inline-block;background:#0B3B8F;color:#fff;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;text-decoration:none">Pay now</a></p>`
    const html = wrap(shopName, 'Your domain needs a payment', body, `Hello ${escape(agentName)}.`)
    const text = `${explanation}\n\nPay now: ${link}`
    await this.mailer
      .send({ to: email, subject: `${domain} needs a payment`, html, text })
      .catch((error) => this.log.error(`could not email ${email} about ${domain}'s grace period: ${String(error)}`))
  }

  private async alertDeactivated(domain: string, agentName: string, email: string): Promise<void> {
    const shopName = await this.platformName()
    const link = appUrl(this.config, '/app/shop-look')
    const explanation =
      `${escape(domain)} has been switched off, its renewal went unpaid past the grace period. ` +
      'Pay it from your dashboard any time to bring it straight back.'
    const body =
      `<p style="margin:0 0 18px;font-size:15px;line-height:1.6">${explanation}</p>` +
      `<p style="margin:0"><a href="${link}" style="display:inline-block;background:#0B3B8F;color:#fff;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px;text-decoration:none">Pay and reactivate</a></p>`
    const html = wrap(shopName, 'Your domain was switched off', body, `Hello ${escape(agentName)}.`)
    const text = `${explanation}\n\nPay and reactivate: ${link}`
    await this.mailer
      .send({ to: email, subject: `${domain} was switched off`, html, text })
      .catch((error) => this.log.error(`could not email ${email} that ${domain} was deactivated: ${String(error)}`))
  }

  /**
   * The agent's own retry, from balance, usable any time a domain is behind
   * on its renewal, in grace or already deactivated. Reuses
   * `DomainsService.chargeCycle` exactly, then reactivates if this was what
   * had been switched off.
   */
  async payByBalance(userId: string, mode: DomainMode): Promise<{ ok: boolean }> {
    const domain = await this.prisma.customDomain.findUnique({ where: { userId_mode: { userId, mode } } })
    if (!domain) throw new NotFoundError('You have no domain on file.')
    // Only a domain that is actually behind on a payment owes one. A domain
    // that is merely waiting to go live, or was switched off for not reaching
    // us, is brought back by the checks, not by paying; paying would have put
    // it on the air without ever being seen serving.
    if (!domain.graceEndsAt) {
      throw new ConflictError('NOT_DUE', 'This domain is not behind on a payment.')
    }

    const result = await this.domains.chargeCycle(domain.id)
    if (result.ok && !domain.active) {
      await this.prisma.customDomain.update({ where: { id: domain.id }, data: { active: true } })
    }
    return result
  }

  /**
   * Start a live Paystack charge for one cycle, the fallback when the
   * balance path just failed. `amount`/`email` mirror an ordinary checkout
   * (`OrdersService.place`), just for a domain's own price instead of a
   * bundle's, and the reference is derived from the domain and the exact
   * moment asked, Paystack rejects a duplicate, which is what makes this
   * safe to retry.
   */
  async startPaystackPayment(
    userId: string,
    mode: DomainMode,
    origin: string | undefined,
  ): Promise<{ authorizationUrl: string; reference: string }> {
    const domain = await this.prisma.customDomain.findUnique({
      where: { userId_mode: { userId, mode } },
      include: { user: { select: { email: true, name: true } } },
    })
    if (!domain) throw new NotFoundError('You have no domain on file.')
    // Only a domain that is actually behind on a payment owes one. A domain
    // that is merely waiting to go live, or was switched off for not reaching
    // us, is brought back by the checks, not by paying; paying would have put
    // it on the air without ever being seen serving.
    if (!domain.graceEndsAt) {
      throw new ConflictError('NOT_DUE', 'This domain is not behind on a payment.')
    }
    if (domain.priceAmount <= 0) {
      throw new ValidationError('This domain has no price set, nothing to pay.')
    }

    const reference = `DOMREN-${domain.id}-${Date.now()}`
    // The renewal and its Payment row both exist before Paystack is asked, the
    // same as an order's checkout: the Payment is what the webhook, the sweep
    // and the late-approval revival look for, and the renewal is what
    // `DomainsService.applyRenewalPaid` applies, so neither can be missing
    // when the money lands. The period is provisional, set again from when
    // the payment actually lands.
    const periodStart = new Date()
    await this.prisma.$transaction([
      this.prisma.payment.create({
        data: { reference, purpose: 'domain_renewal', amount: domain.priceAmount, userId },
      }),
      this.prisma.domainRenewal.create({
        data: {
          domainId: domain.id,
          amount: domain.priceAmount,
          method: 'paystack',
          status: 'pending',
          periodStart,
          periodEnd: addInterval(periodStart, domain.billingInterval),
          paystackReference: reference,
        },
      }),
    ])
    const result = await this.paystack.initialise({
      reference,
      amount: domain.priceAmount,
      email: domain.user.email,
      callbackUrl: appUrl(this.config, `/app/shop-look?domainPayment=${encodeURIComponent(reference)}`, origin),
      metadata: { purpose: 'domain_renewal', domainId: domain.id },
    })
    if (!result.ok) {
      await this.prisma.$transaction([
        this.prisma.payment.update({
          where: { reference },
          data: { status: 'failed', providerResponse: result.reason.slice(0, 2000) },
        }),
        this.prisma.domainRenewal.update({ where: { paystackReference: reference }, data: { status: 'failed' } }),
      ])
      throw new ValidationError(`Could not start that payment: ${result.reason}`)
    }

    return { authorizationUrl: result.authorizationUrl, reference }
  }
}
