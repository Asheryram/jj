import { test } from 'node:test'
import assert from 'node:assert/strict'
import type { Order } from '@prisma/client'
import { OrderNoticesService } from './order-notices.service'
import { toOrderFor, toTrackedOrder, toOrder, emailStatusOf } from '../common/mappers'

type Row = Record<string, unknown>

function order(over: Partial<Order> = {}): Order {
  return {
    id: 'o1',
    reference: 'JD-1001',
    productName: 'MTN 5GB',
    recipient: '0244123456',
    salePrice: 1212,
    status: 'processing',
    refunded: false,
    buyerEmail: 'kofi@example.com',
    emailReceivedAt: null,
    emailDeliveredAt: null,
    emailRefundedAt: null,
    emailFailure: null,
    createdAt: new Date(),
    split: { supplierCost: 0, processingFee: 0, shares: [] },
    ...over,
  } as unknown as Order
}

function harness(rows: Order[], send: (mail: { to: string; subject: string; text: string; html: string }) => Promise<{ sent: boolean; reason?: string }>) {
  const store = new Map(rows.map((r) => [r.id, { ...r } as unknown as Row]))
  const prisma = {
    order: {
      findMany: async () => [...store.values()].filter((r) => r.buyerEmail) as unknown as Order[],
      findUnique: async ({ where }: { where: { id: string } }) => (store.get(where.id) ?? null) as unknown as Order | null,
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const row = store.get(where.id as string)
        const key = Object.keys(where).find((k) => k !== 'id')!
        if (!row || row[key] !== null) return { count: 0 }
        Object.assign(row, data)
        return { count: 1 }
      },
      update: async ({ where, data }: { where: { id: string }; data: Row }) => {
        Object.assign(store.get(where.id)!, data)
      },
    },
    branding: { findFirst: async () => ({ shopName: 'JKBK' }) },
    refundRequest: { findUnique: async () => ({ amount: 1212 }) },
  }
  const service = new OrderNoticesService(prisma as never, { send } as never)
  return { service, store }
}

test('an order with no email is never mailed', async () => {
  const sent: string[] = []
  const { service } = harness([order({ buyerEmail: null })], async (m) => (sent.push(m.subject), { sent: true }))
  await service.notify(order({ buyerEmail: null }))
  assert.equal(sent.length, 0)
})

test('paid order gets "received" exactly once', async () => {
  const sent: string[] = []
  const o = order()
  const { service } = harness([o], async (m) => (sent.push(m.subject), { sent: true }))
  await service.notify(o)
  await service.notify(o)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /We got your order JD-1001/)
})

test('unpaid or abandoned orders get nothing', async () => {
  const sent: string[] = []
  for (const status of ['awaiting_payment', 'failed'] as const) {
    const o = order({ status })
    const { service } = harness([o], async (m) => (sent.push(m.subject), { sent: true }))
    await service.notify(o)
  }
  assert.equal(sent.length, 0)
})

test('delivered before "received" went out sends only "delivered"', async () => {
  const sent: string[] = []
  const o = order({ status: 'completed' })
  const { service, store } = harness([o], async (m) => (sent.push(m.subject), { sent: true }))
  await service.notify(o)
  assert.equal(sent.length, 1)
  assert.match(sent[0], /Delivered/)
  assert.ok(store.get('o1')!.emailReceivedAt, 'received is closed off so it is never sent later')
})

test('a refund sends the refund notice with the amount returned, once', async () => {
  const sent: { subject: string; text: string; html: string }[] = []
  const o = order({ status: 'failed', refunded: true })
  const { service } = harness([o], async (m) => (sent.push(m), { sent: true }))
  await service.notify(o)
  await service.notify(o)
  assert.equal(sent.length, 1)
  assert.match(sent[0].subject, /Refund sent/)
  assert.match(sent[0].text, /GHS 12\.12/)
})

test('the full phone number never appears in a notice', async () => {
  const sent: { text: string; html: string }[] = []
  const o = order()
  const { service } = harness([o], async (m) => (sent.push(m), { sent: true }))
  await service.notify(o)
  assert.ok(!sent[0].text.includes('0244123456') && !sent[0].html.includes('0244123456'))
  assert.match(sent[0].text, /024••••56/)
})

test('a failed send is recorded and not retried', async () => {
  let calls = 0
  const o = order()
  const { service, store } = harness([o], async () => (calls++, { sent: false, reason: 'bad address' }))
  await service.notify(o)
  await service.notify(o)
  assert.equal(calls, 1)
  assert.match(String(store.get('o1')!.emailFailure), /received: bad address/)
})

test('two sweeps racing cannot both send the same notice', async () => {
  let calls = 0
  const o = order()
  const { service } = harness([o], async () => (calls++, { sent: true }))
  await Promise.all([service.notify(o), service.notify(o)])
  assert.equal(calls, 1)
})

test('agents and the public tracker never get the address; admins do', () => {
  const row = order({ emailReceivedAt: new Date() })
  assert.equal(toOrder(row).buyerEmail, 'kofi@example.com')
  assert.equal('buyerEmail' in toOrderFor(row, 'agent-1'), false)
  assert.equal(toOrderFor(row, 'agent-1').emailStatus, 'sent')
  const tracked = toTrackedOrder(row) as Record<string, unknown>
  assert.equal('buyerEmail' in tracked || 'emailStatus' in tracked, false)
})

test('badge states', () => {
  assert.equal(emailStatusOf(order({ buyerEmail: null })), 'none')
  assert.equal(emailStatusOf(order()), 'pending')
  assert.equal(emailStatusOf(order({ emailReceivedAt: new Date() })), 'sent')
  assert.equal(emailStatusOf(order({ emailFailure: 'received: x' })), 'failed')
})

// ── Adding an email to an order that already exists ──────────────────────────

import { OrdersService } from './orders.service'

function ordersWith(row: Order | null) {
  let saved: Record<string, unknown> | null = null
  const service = Object.create(OrdersService.prototype) as OrdersService
  ;(service as unknown as { prisma: unknown }).prisma = {
    order: {
      findUnique: async () => row,
      update: async ({ data }: { data: Record<string, unknown> }) => {
        saved = data
        return { ...(row as Order), ...data } as Order
      },
    },
  }
  return { service, saved: () => saved }
}

test('an admin can add an email to an order still in progress; it is lower-cased', async () => {
  const { service, saved } = ordersWith(order({ buyerEmail: null }))
  const result = await service.setBuyerEmail('o1', '  Kofi@Example.COM ')
  assert.equal(saved()!.buyerEmail, 'kofi@example.com')
  assert.equal(result.buyerEmail, 'kofi@example.com')
})

test('a completed order cannot be given an email', async () => {
  const { service } = ordersWith(order({ status: 'completed' }))
  await assert.rejects(() => service.setBuyerEmail('o1', 'a@b.co'), /already delivered/)
})

test('fixing a typo reopens the notice that failed, and clears the failure', async () => {
  const { service, saved } = ordersWith(order({ emailFailure: 'received: bad address', emailReceivedAt: new Date() }))
  await service.setBuyerEmail('o1', 'right@example.com')
  assert.equal(saved()!.emailReceivedAt, null)
  assert.equal(saved()!.emailFailure, null)
})

test('removing the email just clears it and releases nothing', async () => {
  const { service, saved } = ordersWith(order({ emailFailure: 'received: x', emailReceivedAt: new Date() }))
  await service.setBuyerEmail('o1', '')
  assert.equal(saved()!.buyerEmail, null)
  assert.equal('emailReceivedAt' in saved()!, false)
})

test('an unknown order is refused', async () => {
  const { service } = ordersWith(null)
  await assert.rejects(() => service.setBuyerEmail('nope', 'a@b.co'), /does not exist/)
})
