import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ConflictError, ValidationError } from '../common/domain-errors'
import type { CheckResult } from './domain-checks'
import { DomainsService } from './domains.service'
import { DomainRenewalsService } from './domain-renewals.service'

type Row = {
  id: string
  userId: string
  domain: string
  mode: 'subdomain' | 'custom'
  allowed: boolean
  active: boolean
  requestedAt: Date
  reviewedAt: Date | null
  reviewedBy: string | null
  reason: string | null
  billingInterval: 'monthly' | 'yearly'
  priceAmount: number
  nextRenewalAt: Date | null
  graceEndsAt: Date | null
  reminderStage: number
  verifyToken: string | null
  verifiedAt: Date | null
  lastCheckedAt: Date | null
  checkNote: string | null
  servingAt: Date | null
  downSince: Date | null
  suspendedAt: Date | null
}

const HOUR = 3_600_000
let seq = 0

function row(over: Partial<Row> = {}): Row {
  seq += 1
  return {
    id: `d${seq}`,
    userId: `u${seq}`,
    domain: `shop${seq}.com`,
    mode: 'custom',
    allowed: false,
    active: false,
    requestedAt: new Date(),
    reviewedAt: null,
    reviewedBy: null,
    reason: null,
    billingInterval: 'monthly',
    priceAmount: 1000,
    nextRenewalAt: null,
    graceEndsAt: null,
    reminderStage: 0,
    verifyToken: `jkbk-verify=tok${seq}`,
    verifiedAt: null,
    lastCheckedAt: null,
    checkNote: null,
    servingAt: null,
    downSince: null,
    suspendedAt: null,
    ...over,
  }
}

/** Prisma's compound `userId_mode` key is just two ordinary columns to the fake. */
function flat(where: Record<string, unknown>): Record<string, unknown> {
  const { userId_mode: compound, ...rest } = where as { userId_mode?: { userId: string; mode: string } }
  return compound ? { ...rest, ...compound } : rest
}

const sameValue = (a: unknown, b: unknown) =>
  a instanceof Date && b instanceof Date ? a.getTime() === b.getTime() : (a ?? null) === (b ?? null)

function matches(r: Record<string, unknown>, where: Record<string, unknown>): boolean {
  return Object.entries(where).every(([key, want]) => {
    const have = r[key]
    if (want && typeof want === 'object' && !(want instanceof Date)) {
      const op = want as { not?: unknown; lte?: Date; gte?: Date; gt?: Date | number; lt?: number }
      if ('not' in op) return !sameValue(have, op.not)
      const num = (v: unknown) => (v instanceof Date ? v.getTime() : typeof v === 'number' ? v : NaN)
      // Every comparison present must hold, so a range like { gt, lte } works.
      const checks: boolean[] = []
      if (op.lte !== undefined) checks.push(num(have) <= num(op.lte))
      if (op.gte !== undefined) checks.push(num(have) >= num(op.gte))
      if (op.gt !== undefined) checks.push(num(have) > num(op.gt))
      if (op.lt !== undefined) checks.push(num(have) < num(op.lt))
      if (checks.length) return checks.every(Boolean)
    }
    return sameValue(have, want)
  })
}

interface World {
  rows: Row[]
  balances: Record<string, number>
  pricing: Record<string, { priceAmount: number; costAmount?: number; priceSetAt: Date | null }>
  renewals: { domainId: string; status: string; amount: number; createdAt: Date }[]
  earnings: number
  roles: Record<string, { role: string; status: string; name: string; email: string }>
}

function build(world: World, checks: { ownership?: () => CheckResult | Promise<CheckResult>; serving?: () => CheckResult | Promise<CheckResult> } = {}, env: Record<string, string> = {}) {
  // Always a copy, like a real read: a row read a moment ago must not change
  // under the reader's feet just because someone else wrote it since.
  const withUser = (r: Row | undefined, include: unknown) =>
    r
      ? {
          ...r,
          ...(include
            ? { user: { referralCode: 'CODE', ...(world.roles[r.userId] ?? { role: 'agent', status: 'active', name: 'A', email: 'a@x.com' }) } }
            : {}),
        }
      : r

  const customDomain = {
    findUnique: async ({ where, include, select }: { where: Partial<Row>; include?: unknown; select?: unknown }) =>
      withUser(world.rows.find((r) => matches(r, flat(where))), include ?? (select && (select as { user?: unknown }).user)) ?? null,
    findUniqueOrThrow: async ({ where, include }: { where: Partial<Row>; include?: unknown }) => {
      const found = world.rows.find((r) => matches(r, flat(where)))
      if (!found) throw new Error('not found')
      return withUser(found, include)
    },
    findMany: async ({ where, include }: { where: Record<string, unknown>; include?: unknown }) =>
      world.rows.filter((r) => matches(r, flat(where))).map((r) => withUser(r, include)),
    update: async ({ where, data }: { where: Partial<Row>; data: Partial<Row> }) => {
      const found = world.rows.find((r) => matches(r, flat(where)))
      if (!found) throw new Error('not found')
      Object.assign(found, data)
      return found
    },
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = world.rows.filter((r) => matches(r, where))
      hit.forEach((r) => Object.assign(r, data))
      return { count: hit.length }
    },
    deleteMany: async ({ where }: { where: Record<string, unknown> }) => {
      const before = world.rows.length
      world.rows = world.rows.filter((r) => !matches(r, where))
      return { count: before - world.rows.length }
    },
    upsert: async ({ where, create, update }: { where: Record<string, unknown>; create: Partial<Row>; update: Partial<Row> }) => {
      const key = flat(where)
      const found = world.rows.find((r) => matches(r, key))
      if (found) return Object.assign(found, update)
      const made = row({ ...create, verifyToken: null, verifiedAt: null, ...create } as Partial<Row>)
      world.rows.push(made)
      return made
    },
    count: async ({ where }: { where: Record<string, unknown> }) => world.rows.filter((r) => matches(r, where)).length,
  }

  // One transaction at a time, the way Postgres' row lock makes a second
  // writer wait for the first.
  let queue: Promise<unknown> = Promise.resolve()
  const db = {
    customDomain,
    domainPricing: {
      findUnique: async ({ where }: { where: { mode_interval: { mode: string; interval: string } } }) =>
        world.pricing[`${where.mode_interval.mode}:${where.mode_interval.interval}`] ?? null,
      findMany: async () =>
        Object.entries(world.pricing).map(([key, row]) => {
          const [mode, interval] = key.split(':')
          return { mode, interval, costAmount: 0, ...row }
        }),
      upsert: async ({
        where,
        create,
        update,
      }: {
        where: { mode_interval: { mode: string; interval: string } }
        create: Record<string, unknown>
        update: Record<string, unknown>
      }) => {
        const key = `${where.mode_interval.mode}:${where.mode_interval.interval}`
        const existing = world.pricing[key]
        world.pricing[key] = { priceAmount: 0, costAmount: 0, priceSetAt: null, ...(existing ?? create), ...(existing ? update : {}) } as never
        return world.pricing[key]
      },
    },
    domainRenewal: {
      count: async ({ where }: { where: { domainId: string; status: string; createdAt: { gte: Date } } }) =>
        world.renewals.filter((x) => x.domainId === where.domainId && x.status === where.status && x.createdAt >= where.createdAt.gte).length,
      create: async ({ data }: { data: { domainId: string; status: string; amount: number } }) => {
        world.renewals.push({ ...data, createdAt: new Date() })
        return { id: `r${world.renewals.length}`, ...data }
      },
    },
    user: { findUniqueOrThrow: async ({ where }: { where: { id: string } }) => ({ balance: world.balances[where.id] ?? 0 }) },
    earning: { create: async () => { world.earnings += 1 } },
    $executeRaw: async (_strings: TemplateStringsArray, amount: number, userId: string) => {
      if ((world.balances[userId] ?? 0) < amount) return 0
      world.balances[userId] -= amount
      return 1
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => {
      const run = queue.then(() => fn(db))
      queue = run.catch(() => undefined)
      return run
    },
  }

  const ledger = { record: async () => undefined }
  const checker = {
    ownership: async () => (checks.ownership ? checks.ownership() : ({ ok: true } as CheckResult)),
    serving: async () => (checks.serving ? checks.serving() : ({ ok: true } as CheckResult)),
  }
  const config = { get: (key: string) => env[key] }
  const service = new DomainsService(db as never, config as never, ledger as never, checker as never)
  return { db, service, checker, config }
}

function world(over: Partial<World> = {}): World {
  return {
    rows: [],
    balances: {},
    pricing: {
      'custom:monthly': { priceAmount: 1000, priceSetAt: new Date() },
      'custom:yearly': { priceAmount: 10000, priceSetAt: new Date() },
      'subdomain:monthly': { priceAmount: 500, priceSetAt: new Date() },
    },
    renewals: [],
    earnings: 0,
    roles: {},
    ...over,
  }
}

const asks = (domain: string) => ({ mode: 'custom' as const, domain, billingInterval: 'monthly' as const })

// ── requests ───────────────────────────────────────────────────────────────

test('requests stay closed until a price was set on purpose, a bare 0 row is not "free"', async () => {
  const w = world({ pricing: { 'custom:monthly': { priceAmount: 0, priceSetAt: null } } })
  const { service } = build(w)
  await assert.rejects(service.request('u1', asks('kofi.com')), (error) => error instanceof ValidationError && /not open/.test(error.message))
  assert.equal(w.rows.length, 0)

  // An admin saving 0 deliberately is a free domain, and that does open it.
  w.pricing['custom:monthly'] = { priceAmount: 0, priceSetAt: new Date() }
  const view = await service.request('u1', asks('kofi.com'))
  assert.equal(view.priceAmount, 0)
})

test('the price an agent is quoted and keeps is the platform part plus the admin part', async () => {
  const w = world({ pricing: { 'custom:monthly': { costAmount: 500, priceAmount: 300, priceSetAt: new Date() } } })
  const { service } = build(w)
  const view = await service.request('u1', asks('kofi.com'))
  assert.equal(view.priceAmount, 800)
  assert.equal(w.rows[0].priceAmount, 800, 'snapshotted as the sum')
})

test('an agent cannot claim our own domain, the app address, or a name that is not public', async () => {
  const { service } = build(world(), {}, { PLATFORM_ROOT_DOMAIN: 'jkbkdatahub.com', PUBLIC_APP_URL: 'https://app.example-hub.org' })
  for (const bad of ['jkbkdatahub.com', 'admin.jkbkdatahub.com', 'api.jkbkdatahub.com', 'app.example-hub.org', 'x.local', 'shop.internal', 'nodots', 'a b.com', 'https://kofi.com']) {
    await assert.rejects(service.request('u1', asks(bad)), ValidationError, bad)
  }
})

test('a custom domain starts unproven with its own code and gets the DNS steps; a subdomain starts proven', async () => {
  const { service } = build(world(), {}, { PLATFORM_ROOT_DOMAIN: 'jkbkdatahub.com', DOMAIN_CNAME_TARGET: 'edge.newhost.net' })
  const custom = await service.request('u1', asks('shop.kofi.com'))
  assert.equal(custom.verified, false)
  assert.match(custom.dns?.txt.value ?? '', /^jkbk-verify=[0-9a-f]{32}$/)
  assert.equal(custom.dns?.txt.name, '_jkbk-verify.shop.kofi.com')
  assert.equal(custom.dns?.txt.host, '_jkbk-verify.shop')
  assert.deepEqual(custom.dns?.point, { host: 'shop', type: 'CNAME', value: 'edge.newhost.net', bare: false })

  const sub = await service.request('u2', { mode: 'subdomain', label: 'kwame', billingInterval: 'monthly' })
  assert.equal(sub.domain, 'kwame.jkbkdatahub.com')
  assert.equal(sub.verified, true)
  assert.equal(sub.dns, null)
})

test('a bare domain is told to use an A record only when an address is configured', async () => {
  const withIp = await build(world(), {}, { DOMAIN_APEX_IP: '203.0.113.9' }).service.request('u1', asks('kofi.com'))
  assert.deepEqual(withIp.dns?.point, { host: '@', type: 'A', value: '203.0.113.9', bare: true })
  const without = await build(world()).service.request('u1', asks('kofi.com'))
  assert.equal(without.dns?.point.type, 'CNAME')
  assert.equal(without.dns?.point.bare, true)
})

test('sending the same pending domain again keeps the proof code and the place in the queue', async () => {
  const w = world()
  const { service } = build(w)
  const first = await service.request('u1', asks('kofi.com'))
  const code = first.dns?.txt.value
  const again = await service.request('u1', asks('kofi.com'))
  assert.equal(again.dns?.txt.value, code)
  assert.equal(again.requestedAt, first.requestedAt)
})

test('while a domain is live, asking for a different one is refused rather than switching the shop off', async () => {
  const live = row({ userId: 'u1', domain: 'kofi.com', allowed: true, active: true, verifiedAt: new Date() })
  const w = world({ rows: [live] })
  const { service } = build(w)
  await assert.rejects(service.request('u1', asks('other.com')), (error) => error instanceof ConflictError && error.code === 'DOMAIN_LIVE')
  assert.equal(live.active, true)
  assert.equal(live.domain, 'kofi.com')
  // Re-sending the live one changes nothing, and a different billing period needs a removal first.
  assert.equal((await service.request('u1', asks('kofi.com'))).active, true)
  await assert.rejects(service.request('u1', { ...asks('kofi.com'), billingInterval: 'yearly' }), ValidationError)
})

test('a name someone else holds is theirs, unless their claim was never proven, approved, and has gone stale', async () => {
  const fresh = row({ userId: 'other', domain: 'kofi.com', requestedAt: new Date() })
  const w = world({ rows: [fresh] })
  const { service } = build(w)
  await assert.rejects(service.request('u1', asks('kofi.com')), (error) => error instanceof ConflictError && error.code === 'DOMAIN_TAKEN')

  fresh.requestedAt = new Date(Date.now() - 49 * HOUR)
  const taken = await service.request('u1', asks('kofi.com'))
  assert.equal(taken.domain, 'kofi.com')
  assert.equal(w.rows.filter((r) => r.domain === 'kofi.com').length, 1)
  assert.equal(w.rows.find((r) => r.domain === 'kofi.com')?.userId, 'u1')

  // An old claim that WAS proven (or approved) is never taken from its owner.
  const proven = row({ userId: 'owner', domain: 'proven.com', requestedAt: new Date(Date.now() - 400 * HOUR), verifiedAt: new Date() })
  w.rows.push(proven)
  await assert.rejects(service.request('u1', asks('proven.com')), ConflictError)
})

// ── one of each kind ───────────────────────────────────────────────────────

const ROOT = { PLATFORM_ROOT_DOMAIN: 'jkbkdatahub.com' }
const asksSub = (label: string) => ({ mode: 'subdomain' as const, label, billingInterval: 'monthly' as const })

test('an agent can hold a subdomain AND a domain of their own, side by side', async () => {
  const w = world()
  const { service } = build(w, {}, ROOT)
  await service.request('u1', asksSub('sage'))
  await service.request('u1', asks('bundles.yramz.site'))
  const mine = await service.mine('u1')
  assert.deepEqual(mine.map((d) => d.domain).sort(), ['bundles.yramz.site', 'sage.jkbkdatahub.com'])
  assert.equal(w.rows.length, 2)
})

test('a live domain of one kind does not block asking for the other kind', async () => {
  const live = row({ userId: 'u1', mode: 'custom', domain: 'kofi.com', allowed: true, active: true, verifiedAt: new Date() })
  const w = world({ rows: [live] })
  const { service } = build(w, {}, ROOT)
  const sub = await service.request('u1', asksSub('kofi'))
  assert.equal(sub.domain, 'kofi.jkbkdatahub.com')
  assert.equal(live.active, true, 'the live own domain is untouched')
  // But within one kind, replacing a live one is still refused.
  await assert.rejects(service.request('u1', asks('other.com')), (error) => error instanceof ConflictError && error.code === 'DOMAIN_LIVE')
})

test('removing one kind leaves the other alone, and each is billed and charged on its own', async () => {
  const sub = ready({ userId: 'u1', mode: 'subdomain', domain: 'sage.jkbkdatahub.com', priceAmount: 500 })
  const own = ready({ userId: 'u1', mode: 'custom', domain: 'bundles.yramz.site', priceAmount: 1000 })
  const w = world({ rows: [sub, own], balances: { u1: 5000 } })
  const { service } = build(w, {}, ROOT)

  assert.equal((await service.tryActivate(sub.id, { pay: true })).ok, true)
  assert.equal(w.balances.u1, 4500)
  assert.equal(own.active, false, 'the other is not switched on by the first')
  assert.equal((await service.tryActivate(own.id, { pay: true })).ok, true)
  assert.equal(w.balances.u1, 3500)

  await service.remove('u1', 'subdomain')
  assert.deepEqual(w.rows.map((r) => r.domain), ['bundles.yramz.site'])
  assert.equal(own.active, true)
  await assert.rejects(service.remove('u1', 'subdomain'), /no domain/i)
})

test('"Check now" works on the kind it was asked about, not the other', async () => {
  const sub = row({ userId: 'u1', mode: 'subdomain', domain: 'sage.jkbkdatahub.com', allowed: true, verifiedAt: new Date() })
  const own = row({ userId: 'u1', mode: 'custom', domain: 'bundles.yramz.site', allowed: true })
  const w = world({ rows: [sub, own], balances: { u1: 5000 } })
  const { service } = build(w, {}, ROOT)
  const view = await service.checkNow('u1', 'custom')
  assert.equal(view.domain, 'bundles.yramz.site')
  assert.equal(view.payDue, 'first', 'seen serving, now it waits for its agent to pay')
  assert.equal(own.active, false)
  assert.equal(sub.active, false)
  assert.equal(w.balances.u1, 5000)
})

// ── ownership ──────────────────────────────────────────────────────────────

test('ownership is proven by the record, and a miss leaves a note for the agent', async () => {
  const r = row({ domain: 'kofi.com' })
  const w = world({ rows: [r] })
  let found = false
  const { service } = build(w, { ownership: () => (found ? { ok: true } : { ok: false, note: 'no record yet' }) })

  assert.equal(await service.verifyOwnership(r.id), false)
  assert.equal(r.verifiedAt, null)
  assert.equal(r.checkNote, 'no record yet')
  assert.ok(r.lastCheckedAt)

  found = true
  assert.equal(await service.verifyOwnership(r.id), true)
  assert.ok(r.verifiedAt)
  assert.equal(r.checkNote, null)
})

test('a proof for the old name never verifies a new one asked for mid-lookup', async () => {
  const r = row({ domain: 'old.com', userId: 'u1' })
  const w = world({ rows: [r] })
  const { service } = build(w, {
    ownership: () => {
      // The agent swaps the domain while the DNS lookup for the old one is still running.
      r.domain = 'new.com'
      r.verifyToken = 'jkbk-verify=fresh'
      return { ok: true }
    },
  })
  assert.equal(await service.verifyOwnership(r.id), false)
  assert.equal(r.verifiedAt, null)
})

// ── going live ─────────────────────────────────────────────────────────────

const ready = (over: Partial<Row> = {}) =>
  row({ allowed: true, verifiedAt: new Date(), priceAmount: 1000, ...over })

test('going live is blocked, with a reason, until approved, proven, unsuspended and not owing', async () => {
  const cases: [Partial<Row>, RegExp][] = [
    [{ allowed: false }, /not been approved/],
    [{ verifiedAt: null }, /Ownership/],
    [{ suspendedAt: new Date() }, /admin/],
    [{ graceEndsAt: new Date() }, /overdue/],
  ]
  for (const [over, expected] of cases) {
    const r = ready({ userId: 'u1', ...over })
    const w = world({ rows: [r], balances: { u1: 99999 } })
    const { service } = build(w, { serving: () => { throw new Error('must not even look') } })
    const result = await service.tryActivate(r.id)
    assert.equal(result.ok, false)
    assert.match(result.note ?? '', expected)
    assert.equal(r.active, false)
    assert.equal(w.balances.u1, 99999, 'nothing is charged for a blocked domain')
  }
  const inactive = ready({ userId: 'u2' })
  const w = world({ rows: [inactive], roles: { u2: { role: 'agent', status: 'suspended', name: 'A', email: 'a@x.com' } }, balances: { u2: 5000 } })
  assert.equal((await build(w).service.tryActivate(inactive.id)).ok, false)
})

test('a domain that does not serve us is not charged and not switched on', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  const { service } = build(w, { serving: () => ({ ok: false, note: 'another site is showing' }) })
  const result = await service.tryActivate(r.id)
  assert.equal(result.ok, false)
  assert.equal(r.active, false)
  assert.equal(r.checkNote, 'another site is showing')
  assert.equal(w.balances.u1, 5000)
  assert.equal(w.renewals.length, 0)
})

test('a first charge the balance cannot cover leaves it off, with no grace period handed out', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 400 } })
  const { service } = build(w)
  const result = await service.tryActivate(r.id, { pay: true })
  assert.equal(result.ok, false)
  assert.match(result.note ?? '', /GHS 10\.00/)
  assert.equal(r.active, false)
  assert.equal(r.graceEndsAt, null, 'nothing was live, so there is nothing to give grace on')
  assert.equal(w.balances.u1, 400)
  assert.equal(w.renewals.length, 0)
})

test('a serving, proven, approved domain is NOT charged by itself, it waits for the agent to pay', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  const { service } = build(w)
  const result = await service.tryActivate(r.id)
  assert.equal(result.ok, false)
  assert.equal(result.awaitingPayment, true)
  assert.equal(result.firstSighting, true)
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000)
  assert.equal(w.renewals.length, 0)
  assert.equal((await service.tryActivate(r.id)).firstSighting, false, 'only the first sighting is news')
  assert.equal(service.mineViewFor(r).payDue, 'first')
})

test('a free domain has nothing to pay and goes live as soon as it serves', async () => {
  const r = ready({ userId: 'u1', priceAmount: 0 })
  const w = world({ rows: [r] })
  const { service } = build(w)
  assert.equal((await service.tryActivate(r.id)).ok, true)
  assert.equal(r.active, true)
  assert.ok(r.nextRenewalAt)
})

test('paying is charged once and switches it on in the same step', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  const { service } = build(w)
  const result = await service.tryActivate(r.id, { pay: true })
  assert.equal(result.ok, true)
  assert.equal(r.active, true)
  assert.equal(w.balances.u1, 4000)
  assert.equal(w.renewals.length, 1)
  assert.ok(r.nextRenewalAt && r.nextRenewalAt.getTime() > Date.now())
  // Asking again is a no-op, not a second charge.
  assert.equal((await service.tryActivate(r.id)).ok, true)
  assert.equal(w.balances.u1, 4000)
})

test('two charges for the same cycle at once take the money once', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  const { service } = build(w)
  const [a, b] = await Promise.all([service.tryActivate(r.id, { pay: true }), service.tryActivate(r.id, { pay: true })])
  assert.equal(a.ok, true)
  assert.equal(b.ok, true)
  assert.equal(w.balances.u1, 4000, 'charged exactly once')
  assert.equal(w.renewals.length, 1)
})

test('a recurring charge that fails still starts grace, once, and keeps the original deadline', async () => {
  const r = ready({ userId: 'u1', active: true, nextRenewalAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [r], balances: { u1: 100 } })
  const { service } = build(w)
  assert.equal((await service.chargeCycle(r.id)).ok, false)
  const deadline = r.graceEndsAt
  assert.ok(deadline)
  assert.equal((await service.chargeCycle(r.id)).ok, false)
  assert.equal(r.graceEndsAt?.getTime(), deadline.getTime())
  assert.equal(r.active, true, 'it keeps serving through grace')
})

test('an existing domain keeps the price it was bought at, whatever the price list says now', async () => {
  const r = ready({ userId: 'u1', active: true, priceAmount: 1000, nextRenewalAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [r], balances: { u1: 100000 } })
  w.pricing['custom:monthly'] = { priceAmount: 9999, priceSetAt: new Date() }
  const { service } = build(w)
  assert.equal((await service.chargeCycle(r.id)).ok, true)
  assert.equal(w.balances.u1, 99000)
})

// ── admin review ───────────────────────────────────────────────────────────

test('an admin cannot mark an unproven domain live, and a suspension sticks until an admin lifts it', async () => {
  const r = row({ userId: 'u1', allowed: true })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  const { service } = build(w)
  await assert.rejects(service.review(r.id, 'admin', { active: true }), (error) => error instanceof ValidationError && /Ownership/.test(error.message))
  assert.equal(r.active, false)

  r.verifiedAt = new Date()
  // A priced domain that was never paid for cannot be put live by an admin's
  // button: it goes live when its agent pays, and nothing is charged for them.
  await assert.rejects(service.review(r.id, 'admin', { active: true }), (error) => error instanceof ValidationError && /agent pays/.test(error.message))
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000)

  r.priceAmount = 0
  await service.review(r.id, 'admin', { active: true })
  assert.equal(r.active, true)

  await service.review(r.id, 'admin', { active: false })
  assert.equal(r.active, false)
  assert.ok(r.suspendedAt, 'switched off on purpose')
  assert.equal((await service.tryActivate(r.id)).ok, false, 'the automatic check cannot undo it')

  await service.review(r.id, 'admin', { active: true })
  assert.equal(r.active, true)
  assert.equal(r.suspendedAt, null)
})

test('a refusal takes a live domain off at once', async () => {
  const r = row({ allowed: true, active: true, verifiedAt: new Date() })
  const { service } = build(world({ rows: [r] }))
  await service.review(r.id, 'admin', { allowed: false, reason: 'not yours' })
  assert.equal(r.active, false)
  assert.equal(r.allowed, false)
})

// ── resolving, removing, checking now ──────────────────────────────────────

test('a host only resolves when approved, live, proven and its agent is active', async () => {
  const ok = ready({ userId: 'u1', domain: 'a.com', active: true })
  const unproven = ready({ userId: 'u2', domain: 'b.com', active: true, verifiedAt: null })
  const w = world({ rows: [ok, unproven] })
  const { service } = build(w)
  assert.ok(await service.resolve('a.com'))
  assert.equal(await service.resolve('b.com'), null)
  assert.equal(await service.resolve('nope.com'), null)
})

test('removing a domain waits out a payment that is still being confirmed', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], renewals: [{ domainId: r.id, status: 'pending', amount: 1000, createdAt: new Date() }] })
  const { service } = build(w)
  await assert.rejects(service.remove('u1', 'custom'), (error) => error instanceof ConflictError && error.code === 'PAYMENT_IN_FLIGHT')
  w.renewals[0].createdAt = new Date(Date.now() - 2 * HOUR)
  await service.remove('u1', 'custom')
  assert.equal(w.rows.length, 0)
})

test('"Check now" proves ownership and says it is ready to pay for, without charging; a hammered button does no extra work', async () => {
  const r = row({ userId: 'u1', allowed: true })
  const w = world({ rows: [r], balances: { u1: 5000 } })
  let lookups = 0
  const { service } = build(w, { ownership: () => { lookups += 1; return { ok: true } } })
  const view = await service.checkNow('u1', 'custom')
  assert.equal(view.verified, true)
  assert.equal(view.active, false)
  assert.equal(view.payDue, 'first')
  assert.equal(w.balances.u1, 5000)
  assert.equal(lookups, 1)
  const again = await service.checkNow('u1', 'custom')
  assert.equal(again.payDue, 'first')
  assert.equal(lookups, 1)
})

// ── the scheduled passes ───────────────────────────────────────────────────

function renewals(w: World, checks: Parameters<typeof build>[1] = {}) {
  const { service, db, config } = build(w, checks)
  const mails: string[] = []
  const mailer = { send: async (mail: { subject: string }) => { mails.push(mail.subject); return { sent: true } } }
  const prisma = Object.assign(db, { branding: { findFirst: async () => null } })
  const sweeper = new DomainRenewalsService(prisma as never, service, {} as never, mailer as never, config as never)
  return { sweeper, service, mails }
}

const kofi = { u1: { role: 'agent', status: 'active', name: 'Kofi', email: 'k@x.com' } }

test('the go-live pass tells the agent a priced domain is ready, once, and never charges', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper, mails } = renewals(w)
  await sweeper.checkPendingGoLive()
  await sweeper.checkPendingGoLive()
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000)
  assert.equal(w.renewals.length, 0)
  assert.deepEqual(mails, [`${r.domain} is ready to go live`])
})

test('the go-live pass puts a free domain live, and tells the agent', async () => {
  const r = ready({ userId: 'u1', priceAmount: 0 })
  const w = world({ rows: [r], roles: kofi })
  const { sweeper, mails } = renewals(w)
  await sweeper.checkPendingGoLive()
  assert.equal(r.active, true)
  assert.deepEqual(mails, [`${r.domain} is live`])
})

test('the go-live pass leaves a suspended domain, and one switched off for non-payment, alone', async () => {
  const suspended = ready({ userId: 'u1', suspendedAt: new Date() })
  const unpaid = ready({ userId: 'u2', graceEndsAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [suspended, unpaid], balances: { u1: 5000, u2: 5000 } })
  const { sweeper, mails } = renewals(w)
  await sweeper.checkPendingGoLive()
  assert.equal(suspended.active, false)
  assert.equal(unpaid.active, false)
  assert.deepEqual(mails, [])
  assert.equal(w.balances.u1, 5000)
  assert.equal(w.balances.u2, 5000)
})

test('the go-live pass looks for proof on unproven custom domains, and ignores ones left unproven for weeks', async () => {
  const recent = row({ userId: 'u1' })
  const old = row({ userId: 'u2', requestedAt: new Date(Date.now() - 20 * 24 * HOUR) })
  const w = world({ rows: [recent, old] })
  const { sweeper } = renewals(w)
  await sweeper.checkPendingGoLive()
  assert.ok(recent.verifiedAt)
  assert.equal(old.verifiedAt, null)
})

test('a renewal waits when the domain is down, bills nothing, and gives up only after a week', async () => {
  const r = ready({ userId: 'u1', active: true, nextRenewalAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: { u1: { role: 'agent', status: 'active', name: 'Kofi', email: 'k@x.com' } } })
  const { sweeper, mails } = renewals(w, { serving: () => ({ ok: false, note: 'not reaching us' }) })

  await sweeper.sweep()
  assert.equal(r.active, true)
  assert.equal(w.balances.u1, 5000, 'not billed while down')
  assert.equal(r.graceEndsAt, null, 'down is not an unpaid bill')
  assert.ok(r.downSince)

  r.downSince = new Date(Date.now() - 8 * 24 * HOUR)
  await sweeper.sweep()
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000)
  assert.deepEqual(mails, [`${r.domain} stopped reaching us`])
})

test('a renewal that falls due is never taken from the balance: grace opens and the agent is told', async () => {
  const r = ready({ userId: 'u1', active: true, nextRenewalAt: new Date(Date.now() - HOUR), downSince: new Date(Date.now() - 24 * HOUR) })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper, mails } = renewals(w)
  await sweeper.sweep()
  await sweeper.sweep()
  assert.equal(w.balances.u1, 5000, 'plenty of balance, still not touched')
  assert.equal(w.renewals.length, 0)
  assert.equal(r.downSince, null)
  assert.equal(r.active, true, 'keeps serving through grace')
  assert.ok(r.graceEndsAt && r.graceEndsAt.getTime() > Date.now() + 4 * 24 * HOUR)
  assert.deepEqual(mails, [`${r.domain} is due for renewal`], 'told once, not every sweep')
})

test('a free domain just rolls its period on, nothing to pay', async () => {
  const r = ready({ userId: 'u1', active: true, priceAmount: 0, nextRenewalAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [r], roles: kofi })
  const { sweeper, mails } = renewals(w)
  await sweeper.sweep()
  assert.equal(r.graceEndsAt, null)
  assert.ok(r.nextRenewalAt && r.nextRenewalAt.getTime() > Date.now())
  assert.deepEqual(mails, [])
})

test('grace that runs out unpaid switches the domain off; paying from balance brings it back', async () => {
  const r = ready({ userId: 'u1', active: true, nextRenewalAt: new Date(Date.now() - 6 * 24 * HOUR), graceEndsAt: new Date(Date.now() - HOUR) })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper, mails } = renewals(w)
  await sweeper.sweep()
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000)
  assert.deepEqual(mails, [`${r.domain} was switched off`])
  assert.deepEqual(await sweeper.payByBalance('u1', 'custom'), { ok: true })
  assert.equal(r.active, true)
  assert.equal(r.graceEndsAt, null)
  assert.equal(w.balances.u1, 4000)
})

test('after a down-deactivation the domain comes back by itself, with no charge', async () => {
  const r = ready({ userId: 'u1', active: false, nextRenewalAt: new Date(Date.now() - 9 * 24 * HOUR), downSince: new Date(Date.now() - 9 * 24 * HOUR) })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper } = renewals(w)
  await sweeper.checkPendingGoLive()
  assert.equal(r.active, true)
  assert.equal(w.balances.u1, 5000)
  assert.equal(r.downSince, null)
})

test('a renewal reminder goes out a week ahead and a day ahead, once each, and starts over after a payment', async () => {
  const r = ready({ userId: 'u1', active: true, nextRenewalAt: new Date(Date.now() + 6 * 24 * HOUR) })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper, service, mails } = renewals(w)
  await sweeper.sweep()
  await sweeper.sweep()
  assert.equal(r.reminderStage, 1)
  r.nextRenewalAt = new Date(Date.now() + 12 * HOUR)
  await sweeper.sweep()
  await sweeper.sweep()
  assert.equal(r.reminderStage, 2)
  assert.equal(mails.length, 2)
  assert.ok(mails.every((m) => m.startsWith(`${r.domain} renews on`)))
  assert.equal(w.balances.u1, 5000, 'a reminder never charges')

  r.nextRenewalAt = new Date(Date.now() - HOUR)
  r.graceEndsAt = new Date(Date.now() + 24 * HOUR)
  assert.equal((await service.chargeCycle(r.id)).ok, true)
  assert.equal(r.reminderStage, 0, 'the next period gets its own reminders')
})

test('paying to go live: from balance when serving, refused while it is not, and only when something is due', async () => {
  const r = ready({ userId: 'u1' })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  let serving = false
  const { sweeper } = renewals(w, { serving: () => (serving ? { ok: true } : { ok: false, note: 'not reaching us' }) })
  const refused = await sweeper.payByBalance('u1', 'custom')
  assert.equal(refused.ok, false)
  assert.equal(r.active, false)
  assert.equal(w.balances.u1, 5000, 'nothing is taken for a site we cannot see')

  serving = true
  assert.equal((await sweeper.payByBalance('u1', 'custom')).ok, true)
  assert.equal(r.active, true)
  assert.equal(w.balances.u1, 4000)
  await assert.rejects(sweeper.payByBalance('u1', 'custom'), (error) => error instanceof ConflictError)
})

test('a suspended domain owes nothing and cannot be paid back on', async () => {
  const r = ready({ userId: 'u1', suspendedAt: new Date() })
  const w = world({ rows: [r], balances: { u1: 5000 }, roles: kofi })
  const { sweeper } = renewals(w)
  await assert.rejects(sweeper.payByBalance('u1', 'custom'), (error) => error instanceof ConflictError)
})

test('what an agent pays is the platform part plus the admin part, each set by its own role', async () => {
  const w = world({ pricing: {} })
  const { service } = build(w)

  // Never saved: closed.
  await assert.rejects(service.request('u1', { mode: 'custom', billingInterval: 'monthly', domain: 'bundles.example.com' } as never))

  // The superadmin saves the platform's part: that alone opens it, the admin part is 0 on purpose.
  await service.setCost('custom', 'monthly', 500)
  const publicView = (await service.pricingList(false)).find((p) => p.mode === 'custom' && p.interval === 'monthly')!
  assert.equal(publicView.priceAmount, 500)
  assert.equal('costAmount' in publicView, false, 'agents only ever see the total')
  assert.equal('adminAmount' in publicView, false)

  // The admin adds theirs on top; the agent pays the sum.
  await service.setPrice('custom', 'monthly', 300)
  const adminView = (await service.pricingList(true)).find((p) => p.mode === 'custom' && p.interval === 'monthly')!
  assert.deepEqual([adminView.costAmount, adminView.adminAmount, adminView.priceAmount], [500, 300, 800])

  // Neither role can overwrite the other's part, and there is no "below cost" rule any more.
  await service.setPrice('custom', 'monthly', 0)
  const after = (await service.pricingList(true)).find((p) => p.mode === 'custom' && p.interval === 'monthly')!
  assert.deepEqual([after.costAmount, after.adminAmount, after.priceAmount], [500, 0, 500])
})
