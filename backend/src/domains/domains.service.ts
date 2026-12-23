import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import { Prisma, type BillingInterval, type DomainMode } from '@prisma/client'
import { PrismaService } from '../prisma/prisma.service'
import { LedgerService } from '../finance/ledger.service'
import { addInterval, renewalPeriodFor } from './renewal-period'
import { ConflictError, NotFoundError, ValidationError } from '../common/domain-errors'
import { DomainChecker } from './domain-checker.service'
import {
  BLOCKED_TLDS,
  DOMAIN_SHAPE,
  newVerifyToken,
  relativeHost,
  verifyRecordName,
  type CheckResult,
} from './domain-checks'

/** What an agent must add at their registrar, built from config so a change of host is one setting, not a code change. */
export interface DnsInstructions {
  /** Proof of ownership. `host` is the short form most registrars want, `name` the full record name. */
  txt: { name: string; host: string; value: string }
  /** Where the domain should point. `a` is set (instead of `cname`) only for a bare domain on a host that wants an IP. */
  point: { host: string; type: 'CNAME' | 'A'; value: string; bare: boolean }
}

export interface MineView {
  domain: string
  mode: DomainMode
  allowed: boolean
  active: boolean
  requestedAt: string
  reviewedAt: string | null
  reason: string | null
  billingInterval: BillingInterval
  /** Pesewas, per `billingInterval`, frozen at request time, a price change never touches a domain that already exists. */
  priceAmount: number
  nextRenewalAt: string | null
  /** Set once a renewal has fallen due unpaid: it keeps serving until this moment, then switches off. */
  graceEndsAt: string | null
  /**
   * What the agent owes right now, if anything. `first`: it serves us and is
   * waiting for the agent to pay to go live. `renewal`: a renewal is due and in
   * its grace window (or was switched off for it). Nothing is ever taken from
   * a balance on its own, both are the agent pressing a pay button.
   */
  payDue: 'first' | 'renewal' | null
  /** Ownership proven: a matching TXT record, or a platform subdomain. */
  verified: boolean
  lastCheckedAt: string | null
  /** Plain-words reason it is not live yet, from the last check. */
  checkNote: string | null
  /** An admin switched it off on purpose. */
  suspended: boolean
  /** Null for a platform subdomain, nothing to set up at a registrar. */
  dns: DnsInstructions | null
}

export interface AdminDomainView extends MineView {
  id: string
  userId: string
  agentName: string
  agentCode: string
}

/** What a domain costs, for one (mode, interval) pair. */
export interface DomainPriceView {
  mode: DomainMode
  interval: BillingInterval
  /**
   * The platform's part (the superadmin's), pesewas. Present only for an
   * admin/superadmin caller: an agent only ever sees the total.
   */
  costAmount?: number
  /** The admin's own part, pesewas, added on top of the platform's. Admin/superadmin callers only. */
  adminAmount?: number
  /** What an agent actually pays: the platform's part plus the admin's part. Always present. */
  priceAmount: number
  /** False until an admin has saved a price on purpose; requests stay closed until then. */
  priceSet: boolean
}

/** Labels no agent can claim as their own subdomain. */
const RESERVED_LABELS = new Set([
  'www', 'app', 'api', 'admin', 'mail', 'ftp', 'ns1', 'ns2', 'root',
  'support', 'help', 'status', 'cdn', 'static', 'assets', 'blog',
  'dashboard', 'portal', 'shop', 'superadmin', 'test',
])

/** A label for a platform subdomain: letters/digits/hyphens, 2-63 characters, never starting or ending with a hyphen. */
const SUBDOMAIN_LABEL_PATTERN = /^(?!-)[a-z0-9-]{2,63}(?<!-)$/

/**
 * An agent's own domain, pointed at their `/s/<code>` shop, see the
 * `CustomDomain` model for why `allowed` and `active` are kept separate.
 */
/** How long a domain keeps serving after a renewal falls due unpaid, before `DomainRenewalsService` deactivates it. */
export const GRACE_PERIOD_DAYS: number = 5

/** An unproven, unapproved claim on a name stops blocking its real owner after this long. */
const STALE_CLAIM_MS = 48 * 60 * 60_000

/** How often one domain's "Check now" actually does work, a faster click is answered from the last result. */
const CHECK_NOW_COOLDOWN_MS = 15_000

@Injectable()
export class DomainsService {
  private readonly log = new Logger(DomainsService.name)

  constructor(
    private readonly prisma: PrismaService,
    private readonly config: ConfigService,
    private readonly ledger: LedgerService,
    private readonly checker: DomainChecker,
  ) {}

  /**
   * A short-lived cache for `isTrustedOrigin`, keyed by hostname.
   *
   * That check runs on every CORS preflight from every visitor to every
   * custom domain, a busy shop can generate one per request. A minute of
   * staleness (a just-revoked domain staying "trusted" a little longer) is a
   * far better trade than a Postgres round trip on every single OPTIONS
   * request. Deliberately in-memory and per-instance: this is a courtesy
   * cache, not a source of truth, so it does not need to survive a restart
   * or agree across replicas.
   */
  private readonly originCache = new Map<string, { allowed: boolean; expiresAt: number }>()
  private static readonly ORIGIN_CACHE_TTL_MS = 60_000

  /** The wildcard root a platform subdomain is composed against, e.g. `jkbkdatahub.com`. */
  private rootDomain(): string {
    const root = this.config.get<string>('PLATFORM_ROOT_DOMAIN')?.trim().toLowerCase()
    if (!root) {
      throw new ValidationError(
        'Subdomains are not set up on this server yet (PLATFORM_ROOT_DOMAIN is not configured).',
      )
    }
    return root
  }

  /**
   * Propose a domain, or change the one already on file.
   *
   * One row per agent (`userId` is unique), so this is an upsert. Resubmitting
   * the same name never wipes progress: an approved or still-pending request
   * is returned as it is, so a double click cannot reset a review, throw away
   * the proof code the agent already published, or take a live shop down.
   * A DIFFERENT name while the current one is live is refused: replacing it
   * would switch the shop off on the spot, and the agent should choose that
   * (remove first), not stumble into it.
   *
   * A custom domain starts unverified with its own proof code; a platform
   * subdomain is verified from the start (we own the root). Either way the
   * price must have been set on purpose, see `priceFor`.
   */
  async request(
    userId: string,
    input: { mode: DomainMode; label?: string; domain?: string; billingInterval: BillingInterval },
  ): Promise<MineView> {
    const domain = input.mode === 'subdomain' ? this.composeSubdomain(input.label) : this.checkedCustomDomain(input.domain)
    const price = await this.priceFor(input.mode, input.billingInterval)
    // One domain of each kind per agent, so "mine" is the one of THIS kind.
    const mine = await this.prisma.customDomain.findUnique({ where: { userId_mode: { userId, mode: input.mode } } })

    if (mine && mine.domain === domain) {
      if (mine.allowed || mine.reviewedAt === null) {
        if (mine.billingInterval === input.billingInterval) return this.view(mine)
        if (mine.allowed) {
          throw new ValidationError('The billing period is fixed while this domain is approved. Remove it first to change it.')
        }
        const updated = await this.prisma.customDomain.update({
          where: { id: mine.id },
          data: { billingInterval: input.billingInterval, priceAmount: price.priceAmount },
        })
        return this.view(updated)
      }
      // A refused request, sent again: falls through and starts the review over.
    } else if (mine?.active) {
      throw new ConflictError(
        'DOMAIN_LIVE',
        `${mine.domain} is live right now. Remove it first if you want a different one, replacing it would switch your shop address off immediately.`,
      )
    }

    const takenByOther = await this.prisma.customDomain.findUnique({ where: { domain } })
    if (takenByOther && takenByOther.userId !== userId) {
      // A claim nobody ever proved or got approved does not lock a name forever:
      // otherwise typing someone else's domain in first would block its real owner.
      const stale =
        takenByOther.verifiedAt === null &&
        !takenByOther.allowed &&
        Date.now() - takenByOther.requestedAt.getTime() > STALE_CLAIM_MS
      if (!stale) {
        throw new ConflictError('DOMAIN_TAKEN', 'That domain is already registered to another account.')
      }
      await this.prisma.customDomain.deleteMany({ where: { id: takenByOther.id, verifiedAt: null, allowed: false } })
    }

    const isCustom = input.mode === 'custom'
    const verifyToken = isCustom ? (mine?.domain === domain && mine.verifyToken) || newVerifyToken() : null
    const verifiedAt = isCustom ? null : new Date()

    // The `findUnique` above proves nothing about what is still true by the
    // time this write runs: two agents submitting the same domain within the
    // same instant can both pass that check before either commits. The `domain`
    // column's own unique constraint is the real guard; a P2002 here means we
    // lost that race, not that something is broken.
    let row
    try {
      row = await this.prisma.customDomain.upsert({
        where: { userId_mode: { userId, mode: input.mode } },
        create: {
          userId,
          domain,
          mode: input.mode,
          billingInterval: input.billingInterval,
          priceAmount: price.priceAmount,
          verifyToken,
          verifiedAt,
        },
        update: {
          domain,
          mode: input.mode,
          billingInterval: input.billingInterval,
          priceAmount: price.priceAmount,
          allowed: false,
          active: false,
          requestedAt: new Date(),
          reviewedAt: null,
          reviewedBy: null,
          reason: null,
          nextRenewalAt: null,
          graceEndsAt: null,
          verifyToken,
          verifiedAt,
          lastCheckedAt: null,
          checkNote: null,
          servingAt: null,
          downSince: null,
          suspendedAt: null,
        },
      })
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictError('DOMAIN_TAKEN', 'That domain is already registered to another account.')
      }
      throw error
    }
    return this.view(row)
  }

  /**
   * An agent's own domain, validated beyond its shape: never one of ours (the
   * platform root and everything under it is what "Our subdomain" is for, and
   * letting it through here would sidestep the reserved-label list), never the
   * app's own address, never a name that cannot be a public website.
   */
  private checkedCustomDomain(raw: string | undefined): string {
    const domain = normalizeDomain(raw ?? '')
    if (!domain || domain.length > 253 || !DOMAIN_SHAPE.test(domain)) {
      throw new ValidationError('Enter a valid domain, like blayshop.com.')
    }
    const tld = domain.slice(domain.lastIndexOf('.') + 1)
    if (BLOCKED_TLDS.has(tld)) {
      throw new ValidationError('That is not a public web address. Enter a domain you own, like blayshop.com.')
    }
    const ours = [this.config.get<string>('PLATFORM_ROOT_DOMAIN'), hostOf(this.config.get<string>('PUBLIC_APP_URL'))]
      .map((value) => value?.trim().toLowerCase())
      .filter((value): value is string => Boolean(value))
    for (const own of ours) {
      if (domain === own || domain.endsWith(`.${own}`)) {
        throw new ValidationError('That address belongs to this platform. Choose "Our subdomain" to get one under it.')
      }
    }
    return domain
  }

  /** Builds and validates `<label>.<PLATFORM_ROOT_DOMAIN>`, rejecting a reserved or malformed label before it reaches the database. */
  private composeSubdomain(rawLabel: string | undefined): string {
    const label = (rawLabel ?? '').trim().toLowerCase()
    if (!SUBDOMAIN_LABEL_PATTERN.test(label)) {
      throw new ValidationError('Pick a label of letters, digits and hyphens, 2-63 characters, like "kwame".')
    }
    if (RESERVED_LABELS.has(label)) {
      throw new ValidationError(`"${label}" is reserved, pick a different one.`)
    }
    return `${label}.${this.rootDomain()}`
  }

  /** Both of an agent's domains, the subdomain first, whichever they have. */
  async mine(userId: string): Promise<MineView[]> {
    const rows = await this.prisma.customDomain.findMany({ where: { userId }, orderBy: { mode: 'asc' } })
    return rows.map((row) => this.view(row))
  }

  /**
   * Drop the agent's own domain, live or not, and go back to the plain
   * `/s/<code>` link.
   *
   * The only self-service option before this was "submit a different domain",
   * which still leaves the old one on file mid-transition. A hard delete
   * rather than a status flag: nothing downstream (ledgers, orders) points at
   * a `CustomDomain` row, so there is no history here worth keeping, and
   * `resolve()` stops answering for it the instant the row is gone.
   */
  async remove(userId: string, mode: DomainMode): Promise<void> {
    const row = await this.prisma.customDomain.findUnique({ where: { userId_mode: { userId, mode } } })
    if (!row) throw new NotFoundError('You have no domain on file.')

    // A Paystack payment for this domain that is still being confirmed would,
    // once confirmed, find no domain to apply to, and the agent would have paid
    // for nothing. Wait for it to settle.
    const inFlight = await this.prisma.domainRenewal.count({
      where: { domainId: row.id, status: 'pending', createdAt: { gte: new Date(Date.now() - 60 * 60_000) } },
    })
    if (inFlight > 0) {
      throw new ConflictError('PAYMENT_IN_FLIGHT', 'A payment for this domain is still being confirmed. Try again in a few minutes.')
    }
    await this.prisma.customDomain.deleteMany({ where: { id: row.id } })
  }

  /** The superadmin's review queue. `pending` means never yet decided. */
  async list(pendingOnly: boolean): Promise<AdminDomainView[]> {
    const rows = await this.prisma.customDomain.findMany({
      where: pendingOnly ? { reviewedAt: null } : {},
      orderBy: { requestedAt: 'desc' },
      include: { user: { select: { name: true, referralCode: true } } },
    })
    return rows.map((row) => ({
      ...this.view(row),
      id: row.id,
      userId: row.userId,
      agentName: row.user.name,
      agentCode: row.user.referralCode,
    }))
  }

  /** How many requests are sitting unreviewed, the superadmin's nav badge. */
  async pendingCount(): Promise<number> {
    return this.prisma.customDomain.count({ where: { reviewedAt: null } })
  }

  /**
   * Approve, refuse or suspend, whichever of `allowed`/`active` is present.
   *
   * Refusing (`allowed: false`) also takes the domain offline: an approval
   * that was just revoked has no business still serving traffic, even though
   * the public resolve endpoint's own `allowed && active` check would already
   * catch it, this keeps the record itself from claiming something false.
   * Approving does NOT also flip `active` on, DNS still has to be confirmed
   * before it actually serves anything.
   *
   * Billing starts when the agent pays, and they can only pay once the domain
   * is seen serving us: an agent should not be charged for time a domain sat
   * waiting on DNS before it ever served a single visitor. Nothing is taken
   * from their balance on its own.
   */
  async review(
    id: string,
    adminId: string,
    input: { allowed?: boolean; active?: boolean; reason?: string },
  ): Promise<AdminDomainView> {
    if (input.allowed === undefined && input.active === undefined) {
      throw new ValidationError('Say what you are changing, allowed, active, or both.')
    }

    const existing = await this.prisma.customDomain.findUnique({
      where: { id },
      include: { user: { select: { name: true, referralCode: true } } },
    })
    if (!existing) throw new NotFoundError('No domain request found.')

    // Going live is not a flag an admin can flip: it goes through exactly the
    // gate the automatic check uses (approved, ownership proven, actually
    // serving, first cycle charged in the same breath), so a person clicking
    // "Mark as live" cannot put an unproven or unpaid domain on the air.
    const goLive = input.allowed !== false && input.active === true && !existing.active
    // Refusing forces active off whatever else the call said.
    const nextActive = input.allowed === false ? false : goLive ? false : (input.active ?? existing.active)
    // An admin switching a domain off is deliberate; the automatic go-live
    // check must not quietly undo it six hours later.
    const holding = input.allowed !== false && input.active === false

    await this.prisma.customDomain.update({
      where: { id },
      data: {
        active: nextActive,
        ...(input.allowed !== undefined
          ? {
              allowed: input.allowed,
              reviewedAt: new Date(),
              reviewedBy: adminId,
              reason: input.allowed ? null : (input.reason ?? existing.reason),
            }
          : {}),
        ...(holding ? { suspendedAt: new Date() } : {}),
        ...(goLive || input.allowed === true ? { suspendedAt: null } : {}),
      },
    })

    if (goLive) {
      const result = await this.tryActivate(id)
      if (result.awaitingPayment) {
        throw new ValidationError('It is serving us and ready. It goes live when the agent pays for it, nothing is charged for them.')
      }
      if (!result.ok) throw new ValidationError(`Not live yet: ${result.note}`)
    }

    const current = await this.prisma.customDomain.findUniqueOrThrow({
      where: { id },
      include: { user: { select: { name: true, referralCode: true } } },
    })
    return {
      ...this.view(current),
      id: current.id,
      userId: current.userId,
      agentName: current.user.name,
      agentCode: current.user.referralCode,
    }
  }

  // ── Checks: ownership, going live, staying live ──────────────────────────

  /** Look for the agent's TXT record. Safe to call any time, any number of times. */
  async verifyOwnership(id: string): Promise<boolean> {
    const row = await this.prisma.customDomain.findUnique({ where: { id } })
    if (!row) return false
    if (row.verifiedAt) return true
    if (row.mode !== 'custom' || !row.verifyToken) return false

    const result = await this.checker.ownership(row.domain, row.verifyToken)
    const now = new Date()
    // Conditional on the SAME name and code: the agent may have swapped the
    // domain while the DNS lookup was running, and a proof for the old name
    // must never verify the new one.
    const claim = await this.prisma.customDomain.updateMany({
      where: { id, domain: row.domain, verifyToken: row.verifyToken, verifiedAt: null },
      data: result.ok
        ? { verifiedAt: now, lastCheckedAt: now, checkNote: null }
        : { lastCheckedAt: now, checkNote: result.note },
    })
    return result.ok && claim.count > 0
  }

  /**
   * Put an approved, proven domain live, or say why not. The only door to
   * `active: true` for a first activation, whether the automatic check, an
   * admin's button or the agent's own "Check now" is the caller.
   *
   * Nothing is ever taken from a balance by this on its own. A priced domain
   * that has never been paid for is only CHECKED here (is it serving us?) and
   * then waits, `awaitingPayment`, until the agent pays: `pay: true` is that
   * act, from the agent's own "Pay" button, and then the charge and the
   * switch-on happen in one transaction (`chargeCycle` with `activate`), so
   * there is no moment where it is live and unpaid or paid and off. A balance
   * that cannot cover it leaves the domain off with a note, and no grace
   * period, because nothing was ever live to be graced.
   *
   * A free domain has nothing to pay and goes live as soon as it serves. One
   * that was switched off for being down (it has been paid for before) comes
   * back as soon as it serves again, without a charge; its next renewal falls
   * due the usual way.
   */
  async tryActivate(
    id: string,
    opts: { pay?: boolean } = {},
  ): Promise<{ ok: boolean; note: string | null; awaitingPayment?: boolean; firstSighting?: boolean }> {
    const row = await this.prisma.customDomain.findUnique({
      where: { id },
      include: { user: { select: { role: true, status: true } } },
    })
    if (!row) return { ok: false, note: 'No such domain.' }
    if (row.active) return { ok: true, note: null }

    const blocker = !row.allowed
      ? 'It has not been approved yet.'
      : !row.verifiedAt
        ? 'Ownership has not been proven yet.'
        : row.suspendedAt
          ? 'It was switched off by an admin.'
          : row.graceEndsAt
            ? 'A renewal payment is overdue, pay it first.'
            : row.user.role !== 'agent' || row.user.status !== 'active'
              ? 'This account is not active.'
              : null
    if (blocker) return { ok: false, note: blocker }

    const seen = await this.lookServing(row)
    if (!seen.ok) return { ok: false, note: seen.note }

    const free = row.priceAmount <= 0
    const returning = row.nextRenewalAt !== null
    if (returning) {
      // Paid for before and switched off only for not reaching us. Back on, no charge.
      await this.prisma.customDomain.updateMany({
        where: { id, domain: row.domain, active: false },
        data: { active: true, downSince: null, servingAt: new Date(), checkNote: null },
      })
      return { ok: true, note: null }
    }
    if (!free && !opts.pay) {
      return { ok: false, note: null, awaitingPayment: true, firstSighting: row.servingAt === null }
    }

    const charged = await this.chargeCycle(id, { activate: true })
    if (!charged.ok) {
      const note = `Your balance could not cover ${cedisText(row.priceAmount)}. Top up or pay by Mobile Money or card.`
      await this.prisma.customDomain.updateMany({ where: { id, domain: row.domain }, data: { checkNote: note } })
      return { ok: false, note }
    }
    return { ok: true, note: null }
  }

  /** Is this domain serving us right now? Records what was found, for the agent's "why isn't it live". */
  async lookServing(row: { id: string; domain: string }): Promise<CheckResult> {
    const seen = await this.checker.serving(row.domain)
    const now = new Date()
    await this.prisma.customDomain.updateMany({
      where: { id: row.id, domain: row.domain },
      data: seen.ok
        ? { lastCheckedAt: now, checkNote: null, servingAt: now, downSince: null }
        : { lastCheckedAt: now, checkNote: seen.note },
    })
    return seen
  }

  /** Is a live domain still serving us, and since when has it not been. Used before a renewal charges. */
  async recheckServing(row: {
    id: string
    domain: string
    downSince: Date | null
  }): Promise<{ ok: boolean; downSince: Date | null }> {
    const seen = await this.checker.serving(row.domain)
    const now = new Date()
    const downSince = seen.ok ? null : (row.downSince ?? now)
    await this.prisma.customDomain.updateMany({
      where: { id: row.id, domain: row.domain },
      data: seen.ok
        ? { lastCheckedAt: now, checkNote: null, servingAt: now, downSince: null }
        : { lastCheckedAt: now, checkNote: seen.note, downSince },
    })
    return { ok: seen.ok, downSince }
  }

  /**
   * The agent's own "Check now": prove ownership if that is what is missing,
   * then try to go live. Rate-limited per domain so a hammered button is a
   * cheap no-op rather than a stream of DNS lookups and outbound requests.
   */
  async checkNow(userId: string, mode: DomainMode): Promise<MineView> {
    const row = await this.prisma.customDomain.findUnique({ where: { userId_mode: { userId, mode } } })
    if (!row) throw new NotFoundError('You have no domain on file.')
    if (row.lastCheckedAt && Date.now() - row.lastCheckedAt.getTime() < CHECK_NOW_COOLDOWN_MS) return this.view(row)

    if (!row.verifiedAt) await this.verifyOwnership(row.id)
    const fresh = await this.prisma.customDomain.findUniqueOrThrow({ where: { id: row.id } })
    if (fresh.verifiedAt && fresh.allowed && !fresh.active && !fresh.graceEndsAt && !fresh.suspendedAt) {
      await this.tryActivate(fresh.id)
    }
    const current = await this.prisma.customDomain.findUnique({ where: { id: row.id } })
    if (!current) throw new NotFoundError('You have no domain on file.')
    return this.view(current)
  }

  /** The row as the agent or admin sees it, with the DNS steps built from config. */
  private view(row: DomainViewRow): MineView {
    return toMineView(row, this.dnsFor(row))
  }

  /** `view`, for callers outside this class (tests, and anything else holding a row). */
  mineViewFor(row: DomainViewRow): MineView {
    return this.view(row)
  }

  private dnsFor(row: { domain: string; mode: DomainMode; verifyToken: string | null }): DnsInstructions | null {
    if (row.mode !== 'custom' || !row.verifyToken) return null
    const name = verifyRecordName(row.domain)
    const target = this.config.get<string>('DOMAIN_CNAME_TARGET')?.trim() || 'cname.vercel-dns.com'
    const apexIp = this.config.get<string>('DOMAIN_APEX_IP')?.trim()
    const host = relativeHost(row.domain, row.domain)
    const bare = host === '@'
    return {
      txt: { name, host: relativeHost(name, row.domain), value: row.verifyToken },
      point:
        bare && apexIp
          ? { host, type: 'A', value: apexIp, bare }
          : { host, type: 'CNAME', value: target, bare },
    }
  }

  /**
   * A domain renewal paid by Paystack, applied inside the payment's own
   * transaction (`PaymentsService.applyPaid`), so the webhook, the browser's
   * return trip, the 15-minute sweep and a late Mobile Money approval all
   * reach it the same way an order's payment does.
   *
   * Claims the renewal from `pending` or `failed`: a prompt approved after an
   * "abandoned" read used to be marked failed here and the money was lost.
   *
   * The cycle starts when it is paid, or, if the domain is already paid up
   * (the agent paid twice, or the balance sweep caught up in the meantime),
   * when the cycle it already has ends. A second payment buys a second cycle
   * rather than vanishing.
   *
   * Returns false when there is nothing to apply (already applied, or no such
   * renewal); the payment itself still stands.
   */
  async applyRenewalPaid(tx: Prisma.TransactionClient, reference: string, paidAt: Date): Promise<boolean> {
    const renewal = await tx.domainRenewal.findUnique({ where: { paystackReference: reference } })
    if (!renewal) {
      this.log.error(`${reference}: paid, but no domain renewal carries this reference`)
      return false
    }
    const claim = await tx.domainRenewal.updateMany({
      where: { id: renewal.id, status: { in: ['pending', 'failed'] } },
      data: { status: 'paid', paidAt },
    })
    if (claim.count === 0) return false

    const domain = await tx.customDomain.findUniqueOrThrow({ where: { id: renewal.domainId } })
    const { periodStart, periodEnd, alreadyPaidUp } = renewalPeriodFor(domain, paidAt)

    await tx.domainRenewal.update({ where: { id: renewal.id }, data: { periodStart, periodEnd } })
    await tx.customDomain.update({
      where: { id: domain.id },
      // A domain an admin switched off stays off: paying for it is not a way around that.
      data: { active: domain.suspendedAt ? domain.active : true, graceEndsAt: null, nextRenewalAt: periodEnd, reminderStage: 0 },
    })
    await this.ledger.record(
      [
        {
          idempotencyKey: LedgerService.key('domain_renewal', renewal.id, 'revenue'),
          kind: 'revenue',
          amount: renewal.amount,
          affectsProfit: true,
          description: `Domain renewal (Paystack) · ${domain.domain}`,
          paymentRef: reference,
          userId: domain.userId,
          occurredAt: paidAt,
        },
      ],
      tx,
    )
    if (alreadyPaidUp) {
      this.log.warn(`${reference}: ${domain.domain} was already paid up, this payment extends it to ${periodEnd.toISOString()}`)
    }
    return true
  }

  /**
   * A domain renewal's Paystack payment closed as unpaid. Mirrors the order
   * being closed: the renewal is marked failed, and `applyRenewalPaid` can
   * still revive it if the money turns up after all.
   */
  async failRenewal(tx: Prisma.TransactionClient, reference: string): Promise<void> {
    await tx.domainRenewal.updateMany({
      where: { paystackReference: reference, status: 'pending' },
      data: { status: 'failed' },
    })
  }

  /**
   * Charge one billing cycle from the balance. Only ever called because the
   * AGENT chose to pay (their "Pay from balance" button, see
   * `DomainRenewalsService.payByBalance`), or for a free domain where nothing
   * is taken; no timer reaches this for a priced domain. Paystack is the
   * agent's other choice, `startPaystackPayment`. One place, one behaviour,
   * for a first payment and a renewal alike.
   *
   * Same conditional-update discipline as every other balance debit in this
   * codebase: Postgres decides whether the balance covers it, not a stale
   * read, so two concurrent charge attempts against the same agent cannot
   * both pass. Failure is not an error here, it is the grace-period path,
   * the caller reads `ok` rather than catching anything.
   */
  async chargeCycle(domainId: string, opts: { activate?: boolean } = {}): Promise<{ ok: boolean }> {
    const domain = await this.prisma.customDomain.findUniqueOrThrow({ where: { id: domainId } })
    const periodStart = new Date()
    const periodEnd = addInterval(periodStart, domain.billingInterval)
    // What a successful cycle writes. A first activation also switches the
    // domain on in the same transaction: charged means live, live means charged.
    const paidUp = {
      nextRenewalAt: periodEnd,
      graceEndsAt: null,
      reminderStage: 0,
      ...(opts.activate ? { active: true, servingAt: periodStart, downSince: null, checkNote: null } : {}),
    }

    return this.prisma.$transaction(async (tx) => {
      // Claim the cycle before charging for it. The sweep, the agent's own
      // "pay now" and a first activation can all arrive at the same domain at
      // once, each having read it a moment ago; only one may charge. The no-op
      // write takes the row lock, and the WHERE no longer matches for whoever
      // comes second, who then just reports where things stand.
      const claim = await tx.customDomain.updateMany({
        where: {
          id: domainId,
          nextRenewalAt: domain.nextRenewalAt,
          graceEndsAt: domain.graceEndsAt,
          active: domain.active,
        },
        data: { nextRenewalAt: domain.nextRenewalAt },
      })
      if (claim.count === 0) {
        const now = await tx.customDomain.findUnique({ where: { id: domainId } })
        return { ok: Boolean(now && now.nextRenewalAt && now.nextRenewalAt > periodStart && !now.graceEndsAt) }
      }

      if (domain.priceAmount <= 0) {
        // Free (an admin set it to 0 on purpose), nothing to charge, just roll
        // the period forward.
        await tx.customDomain.update({ where: { id: domainId }, data: paidUp })
        await tx.domainRenewal.create({
          data: {
            domainId,
            amount: 0,
            method: 'balance',
            status: 'paid',
            periodStart,
            periodEnd,
            paidAt: periodStart,
          },
        })
        return { ok: true }
      }

      const affected = await tx.$executeRaw`
        UPDATE users SET balance = balance - ${domain.priceAmount}
        WHERE id = ${domain.userId} AND balance >= ${domain.priceAmount}
      `

      if (affected === 0) {
        // A first activation that cannot be paid for just does not happen:
        // nothing was live, so there is nothing to give grace on.
        if (opts.activate) return { ok: false }

        await tx.domainRenewal.create({
          data: {
            domainId,
            amount: domain.priceAmount,
            method: 'balance',
            status: 'failed',
            periodStart,
            periodEnd,
          },
        })
        // Grace only starts counting from the first failure, a domain
        // already in grace that fails again keeps the original deadline,
        // not a fresh five days every time it's retried and fails once more.
        if (!domain.graceEndsAt) {
          await tx.customDomain.update({
            where: { id: domainId },
            data: { graceEndsAt: new Date(Date.now() + GRACE_PERIOD_DAYS * 86_400_000) },
          })
        }
        return { ok: false }
      }

      const after = await tx.user.findUniqueOrThrow({
        where: { id: domain.userId },
        select: { balance: true },
      })
      await tx.earning.create({
        data: {
          userId: domain.userId,
          type: 'domain_fee',
          amount: -domain.priceAmount,
          balanceAfter: after.balance,
          description: `Domain renewal · ${domain.domain} · ${domain.billingInterval}`,
          reference: `DOM-${domain.id.slice(0, 8).toUpperCase()}-${periodStart.getTime()}`,
          depth: 0,
        },
      })
      await tx.customDomain.update({ where: { id: domainId }, data: paidUp })
      const renewal = await tx.domainRenewal.create({
        data: {
          domainId,
          amount: domain.priceAmount,
          method: 'balance',
          status: 'paid',
          periodStart,
          periodEnd,
          paidAt: periodStart,
        },
      })
      // Real revenue, the agent paying to keep serving from this domain,
      // not a cost or a pass-through the way `Withdrawal`'s own payout_fee is.
      await this.ledger.record(
        [
          {
            idempotencyKey: LedgerService.key('domain_renewal', renewal.id, 'revenue'),
            kind: 'revenue',
            amount: domain.priceAmount,
            affectsProfit: true,
            description: `Domain renewal · ${domain.domain}`,
            userId: domain.userId,
            occurredAt: periodStart,
          },
        ],
        tx,
      )
      return { ok: true }
    })
  }

  /** Every (mode, interval) price, `includeCost` only for an admin/superadmin caller, see `DomainPriceView.costAmount`. */
  async pricingList(includeCost: boolean): Promise<DomainPriceView[]> {
    const rows = await this.prisma.domainPricing.findMany()
    const byKey = new Map(rows.map((r) => [`${r.mode}:${r.interval}`, r]))
    const modes: DomainMode[] = ['subdomain', 'custom']
    const intervals: BillingInterval[] = ['monthly', 'yearly']

    return modes.flatMap((mode) =>
      intervals.map((interval) => {
        const row = byKey.get(`${mode}:${interval}`)
        return {
          mode,
          interval,
          // What the agent pays is the two parts added together, each set by its own role.
          priceAmount: (row?.costAmount ?? 0) + (row?.priceAmount ?? 0),
          priceSet: Boolean(row?.priceSetAt),
          ...(includeCost ? { costAmount: row?.costAmount ?? 0, adminAmount: row?.priceAmount ?? 0 } : {}),
        }
      }),
    )
  }

  /**
   * The platform's part of the price, superadmin only, enforced by the
   * controller's `@Roles`. Added to the admin's part to make what an agent
   * pays. Saving it is also a deliberate decision that domains are priced.
   */
  async setCost(mode: DomainMode, interval: BillingInterval, costAmount: number): Promise<DomainPriceView[]> {
    if (!Number.isInteger(costAmount) || costAmount < 0) {
      throw new ValidationError('An amount is a whole number of pesewas, 0 or more.')
    }
    await this.prisma.domainPricing.upsert({
      where: { mode_interval: { mode, interval } },
      create: { mode, interval, costAmount, priceSetAt: new Date() },
      update: { costAmount, priceSetAt: new Date() },
    })
    this.log.warn(`domain pricing ${mode}/${interval}: cost set to ${costAmount}`)
    return this.pricingList(true)
  }

  /**
   * The admin's own part of the price (James's), added on top of the
   * platform's part (`setCost`). The agent pays the sum, so neither role can
   * change the other's part. 0 is allowed, on purpose: it means "nothing on top".
   */
  async setPrice(mode: DomainMode, interval: BillingInterval, priceAmount: number): Promise<DomainPriceView[]> {
    if (!Number.isInteger(priceAmount) || priceAmount < 0) {
      throw new ValidationError('An amount is a whole number of pesewas, 0 or more.')
    }
    await this.prisma.domainPricing.upsert({
      where: { mode_interval: { mode, interval } },
      create: { mode, interval, priceAmount, priceSetAt: new Date() },
      update: { priceAmount, priceSetAt: new Date() },
    })
    this.log.warn(`domain pricing ${mode}/${interval}: price set to ${priceAmount}`)
    return this.pricingList(true)
  }

  /**
   * `priceFor` reads the same table `pricingList` does, just one row, for
   * `request()`'s own snapshot. A price nobody ever saved is not "free", it is
   * "not decided": requests stay closed until an admin sets one (0 included,
   * on purpose), so a missing row can never quietly hand out domains for nothing.
   */
  private async priceFor(mode: DomainMode, interval: BillingInterval): Promise<{ priceAmount: number }> {
    const row = await this.prisma.domainPricing.findUnique({ where: { mode_interval: { mode, interval } } })
    if (!row?.priceSetAt) {
      throw new ValidationError('Domains are not open for requests yet. Please check back soon.')
    }
    // The platform's part plus the admin's part: what the agent is quoted, and keeps.
    return { priceAmount: (row.costAmount ?? 0) + row.priceAmount }
  }

  /**
   * The only endpoint a browser actually calls. Both flags must be true, a
   * domain that is approved but not yet DNS-confirmed must not resolve, and
   * neither should one an admin suspended.
   *
   * Also requires the agent themselves still be active, mirroring
   * `CatalogueService.seller()`, a suspended agent's shop link stops selling
   * everywhere else, and their custom domain is not a back door around that.
   */
  async resolve(rawHost: string): Promise<string | null> {
    const domain = normalizeDomain(rawHost)
    const row = await this.prisma.customDomain.findUnique({
      where: { domain },
      select: {
        allowed: true,
        active: true,
        verifiedAt: true,
        user: { select: { referralCode: true, role: true, status: true } },
      },
    })

    if (!row || !row.allowed || !row.active || !row.verifiedAt) return null
    if (row.user.role !== 'agent' || row.user.status !== 'active') return null
    return row.user.referralCode
  }

  /**
   * Whether a browser `Origin` should be trusted for CORS, exactly the same
   * question `resolve` answers, reused rather than duplicated, just cached
   * because of how often this specific caller asks it. See `originCache`.
   */
  async isTrustedOrigin(hostname: string): Promise<boolean> {
    const domain = normalizeDomain(hostname)
    const cached = this.originCache.get(domain)
    const now = Date.now()
    if (cached && cached.expiresAt > now) return cached.allowed

    const allowed = (await this.resolve(domain)) !== null
    this.originCache.set(domain, { allowed, expiresAt: now + DomainsService.ORIGIN_CACHE_TTL_MS })
    return allowed
  }
}

/**
 * What this domain is waiting on the agent to pay, if anything.
 *
 * `first`: approved and proven but never paid for, so not live yet, a priced
 * domain goes live when the agent pays, not when a timer happens to run.
 * `renewal`: a renewal fell due and is in its grace window, or ran out of it.
 * A free domain owes nothing. A suspended one is the admin's to lift, paying
 * does not undo it.
 */
export function paymentDue(row: {
  allowed: boolean
  active: boolean
  priceAmount: number
  nextRenewalAt: Date | null
  graceEndsAt: Date | null
  verifiedAt: Date | null
  suspendedAt: Date | null
}): 'first' | 'renewal' | null {
  if (row.priceAmount <= 0 || row.suspendedAt) return null
  if (row.graceEndsAt) return 'renewal'
  if (row.allowed && row.verifiedAt && !row.active && row.nextRenewalAt === null) return 'first'
  return null
}

/** Everything `toMineView` reads, so a Prisma row satisfies it without a cast. */
interface DomainViewRow {
  domain: string
  mode: DomainMode
  allowed: boolean
  active: boolean
  requestedAt: Date
  reviewedAt: Date | null
  reason: string | null
  billingInterval: BillingInterval
  priceAmount: number
  nextRenewalAt: Date | null
  graceEndsAt: Date | null
  verifyToken: string | null
  verifiedAt: Date | null
  lastCheckedAt: Date | null
  checkNote: string | null
  servingAt: Date | null
  suspendedAt: Date | null
}

function toMineView(row: DomainViewRow, dns: DnsInstructions | null): MineView {
  return {
    domain: row.domain,
    mode: row.mode,
    allowed: row.allowed,
    active: row.active,
    requestedAt: row.requestedAt.toISOString(),
    reviewedAt: row.reviewedAt?.toISOString() ?? null,
    reason: row.reason,
    billingInterval: row.billingInterval,
    priceAmount: row.priceAmount,
    nextRenewalAt: row.nextRenewalAt?.toISOString() ?? null,
    graceEndsAt: row.graceEndsAt?.toISOString() ?? null,
    // The first payment is only offered once we have seen it serving us.
    payDue: ((due) => (due === 'first' && row.servingAt === null ? null : due))(paymentDue(row)),
    verified: row.verifiedAt !== null,
    lastCheckedAt: row.lastCheckedAt?.toISOString() ?? null,
    checkNote: row.checkNote,
    suspended: row.suspendedAt !== null,
    // Once it is proven and live there is nothing left to set up.
    dns: row.active && row.verifiedAt ? null : dns,
  }
}

function hostOf(url: string | undefined): string | undefined {
  if (!url) return undefined
  try {
    return new URL(url).hostname
  } catch {
    return undefined
  }
}

function cedisText(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`
}

/** Lower-cased, trimmed, and stripped of a port, a Host header can carry one. */
function normalizeDomain(input: string): string {
  return input.trim().toLowerCase().replace(/:\d+$/, '').replace(/\.$/, '')
}

// Kept importable from here, where they have always lived.
export { addInterval, renewalPeriodFor }
