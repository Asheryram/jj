import assert from 'node:assert/strict'
import { test } from 'node:test'
import { SupportInboxService } from './support-inbox.service'
import { SupportStaffService } from './support-staff.service'
import type { AuthUser } from '../common/auth'

type Ticket = {
  id: string
  number: number
  kind: string
  name: string
  phone: string
  email: string | null
  message: string
  reference: string | null
  verifiedBy: string | null
  shop: string | null
  reporterUserId: string | null
  status: 'new' | 'working' | 'resolved'
  assignedToId: string | null
  assignedAt: Date | null
  resolvedAt: Date | null
  resolvedById: string | null
  createdAt: Date
}

const base = (over: Partial<Ticket>): Ticket => ({
  id: 't1',
  number: 1,
  kind: 'not_delivered',
  name: 'Ama',
  phone: '0241234567',
  email: null,
  message: 'I paid for 5GB and nothing arrived.',
  reference: null,
  verifiedBy: null,
  shop: null,
  reporterUserId: null,
  status: 'new',
  assignedToId: null,
  assignedAt: null,
  resolvedAt: null,
  resolvedById: null,
  createdAt: new Date('2026-12-22T10:00:00Z'),
  ...over,
})

const user = (id: string, role: AuthUser['role']): AuthUser => ({ id, role, name: id, phone: '0200000000', referralCode: 'X' }) as AuthUser

/** Just enough of Prisma, with the where-clauses actually applied, so access rules are really tested. */
function world(tickets: Ticket[]) {
  const notes: { ticketId: string; authorId: string; body: string; system: boolean; createdAt: Date; id: string }[] = []
  const matches = (t: Ticket, where: any): boolean => {
    if (!where) return true
    if (where.AND) return (where.AND as any[]).every((w) => matches(t, w))
    if (where.OR) return (where.OR as any[]).some((w) => matches(t, w))
    return Object.entries(where).every(([k, v]) => {
      const value = (t as any)[k]
      if (v && typeof v === 'object' && 'not' in (v as object)) return value !== (v as any).not
      return value === v
    })
  }
  const prisma = {
    supportTicket: {
      findMany: async ({ where }: any) => tickets.filter((t) => matches(t, where)),
      count: async ({ where }: any) => tickets.filter((t) => matches(t, where)).length,
      findFirst: async ({ where }: any) => tickets.find((t) => matches(t, where)) ?? null,
      updateMany: async ({ where, data }: any) => {
        const hit = tickets.filter((t) => matches(t, where))
        hit.forEach((t) => Object.assign(t, data))
        return { count: hit.length }
      },
      update: async ({ where, data }: any) => Object.assign(tickets.find((t) => t.id === where.id)!, data),
    },
    supportNote: {
      findMany: async () => notes,
      create: async ({ data }: any) => notes.push({ ...data, id: `n${notes.length}`, createdAt: new Date() }),
    },
    user: {
      findMany: async ({ where }: any) =>
        (where.id.in as string[]).map((id) => ({ id, name: id.toUpperCase() })),
      findFirst: async ({ where }: any) => ({ name: where.id === 'bad' ? null : 'Kofi' }) && where.id === 'bad' ? null : { name: 'Kofi' },
    },
    order: { findUnique: async () => null },
  }
  return { service: new SupportInboxService(prisma as never), tickets, notes }
}

test('a support person sees their own reports and unassigned ones, never somebody else\'s', async () => {
  const { service } = world([
    base({ id: 'mine', assignedToId: 'abena', status: 'working' }),
    base({ id: 'free' }),
    base({ id: 'theirs', assignedToId: 'kofi', status: 'working' }),
  ])
  const list = await service.list(user('abena', 'support'), 'open')
  assert.deepEqual(list.tickets.map((t) => t.id).sort(), ['free', 'mine'])
  await assert.rejects(service.get(user('abena', 'support'), 'theirs'), /could not find/)
})

test('an admin sees every report', async () => {
  const { service } = world([base({ id: 'a', assignedToId: 'abena' }), base({ id: 'b', assignedToId: 'kofi' }), base({ id: 'c' })])
  assert.equal((await service.list(user('boss', 'admin'), 'open')).tickets.length, 3)
  assert.equal((await service.list(user('root', 'superadmin'), 'open')).tickets.length, 3)
})

test('two people cannot both take the same report', async () => {
  const { service } = world([base({ id: 'free' })])
  await service.claim(user('abena', 'support'), 'free')
  await assert.rejects(service.claim(user('kofi', 'support'), 'free'), /already taken|could not find/)
})

test('only the holder (or an admin) can change a report; anyone who can see it can add a note', async () => {
  const { service } = world([base({ id: 'free' })])
  // not taken yet: must claim first
  await assert.rejects(service.setStatus(user('abena', 'support'), 'free', 'resolved'), /Take this report first/)
  await service.claim(user('abena', 'support'), 'free')
  const done = await service.setStatus(user('abena', 'support'), 'free', 'resolved')
  assert.equal(done.status, 'resolved')
  assert.ok(done.resolvedAt)
  // an admin may act on one they do not hold
  const reopened = await service.setStatus(user('boss', 'admin'), 'free', 'working')
  assert.equal(reopened.status, 'working')
  assert.equal(reopened.resolvedAt, null)
})

test('notes are kept, and system notes are marked', async () => {
  const { service } = world([base({ id: 'free' })])
  await service.claim(user('abena', 'support'), 'free')
  const withNote = await service.addNote(user('abena', 'support'), 'free', '  Called, no answer. Will retry.  ')
  assert.equal(withNote.notes.at(-1)?.body, 'Called, no answer. Will retry.')
  assert.equal(withNote.notes.at(-1)?.system, false)
  assert.equal(withNote.notes[0].system, true)
  await assert.rejects(service.addNote(user('abena', 'support'), 'free', '   '), /Write something/)
})

test('only an admin can hand a report to someone', async () => {
  const { service } = world([base({ id: 'free' })])
  await assert.rejects(service.assign(user('abena', 'support'), 'free', 'kofi'), /Only an admin/)
  const handed = await service.assign(user('boss', 'admin'), 'free', 'kofi')
  assert.equal(handed.assignedTo, 'KOFI')
})

test('an admin can manage support accounts only, never an admin\'s', async () => {
  const roles: Record<string, string> = { s1: 'support', a1: 'admin', ag1: 'agent' }
  const calls: string[] = []
  const staff = new SupportStaffService(
    { user: { findUnique: async ({ where }: any) => (roles[where.id] ? { role: roles[where.id] } : null) } } as never,
    {
      createAdmin: async (_i: unknown, _by: unknown, role: string) => (calls.push(`create:${role}`), { id: 'x' }),
      resendLink: async (id: string) => (calls.push(`link:${id}`), {}),
      setStatus: async (id: string, status: string) => (calls.push(`${status}:${id}`), {}),
    } as never,
  )
  await staff.create({ name: 'A', email: 'a@x.com', phone: '0241111111' }, 'boss')
  await staff.setStatus('s1', 'suspended', 'boss')
  await assert.rejects(staff.setStatus('a1', 'suspended', 'boss'), /could not find/)
  await assert.rejects(staff.resendLink('ag1'), /could not find/)
  assert.deepEqual(calls, ['create:support', 'suspended:s1'])
})
