import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MailerService, type Mail } from '../mail/mailer.service'
import type { PrismaService } from '../prisma/prisma.service'
import { SupportService, supportBrief, supportMail, type IssueReport, type OrderFacts } from './support.service'

const report: IssueReport = {
  kind: 'not_delivered',
  name: 'Ama Mensah',
  phone: '0241234567',
  email: 'ama@example.com',
  reference: 'jdc-884120384',
  message: 'I paid for 5GB an hour ago and nothing has arrived.',
}

type StoredOrder = OrderFacts & { buyerUserId: string | null; soldByCode: string | null }

const delivered: StoredOrder = {
  reference: 'JDC-884120384',
  productName: 'MTN 5GB',
  network: 'MTN',
  recipient: '0241234567',
  salePrice: 2162,
  status: 'completed',
  refunded: false,
  buyerPhone: '0241234567',
  buyerUserId: null,
  soldByCode: 'KWAME77',
  soldByAgentName: 'Kwame',
  createdAt: new Date('2026-11-30T10:27:00Z'),
  completedAt: new Date('2026-11-30T10:41:00Z'),
}

let tick = 0
const tickets: Record<string, unknown>[] = []
function service(
  env: Record<string, string | undefined>,
  sent = true,
  orders: Record<string, StoredOrder> = { [delivered.reference]: delivered },
  dbDown = false,
  roster: { id: string; name: string; email: string; lastAt: number | null }[] = [],
) {
  const mails: Mail[] = []
  const selects: Record<string, unknown>[] = []
  const mailer = {
    send: async (mail: Mail) => {
      mails.push(mail)
      return sent ? { sent: true } : { sent: false, reason: 'down' }
    },
  } as unknown as MailerService
  const config = { get: (key: string) => ({ SUPPORT_BRIEF_TO: 'staff@example.com', ...env })[key] } as never
  const prisma = {
    supportTicket: {
      create: async ({ data }: { data: Record<string, unknown> }) => {
        const row = { id: `tk${tickets.length + 1}`, ...data }
        tickets.push(row)
        return { id: row.id }
      },
    },
    user: {
      findFirst: async () =>
        [...roster].sort((a, b) => (a.lastAt ?? -1) - (b.lastAt ?? -1) || a.name.localeCompare(b.name))[0] ?? null,
      update: async (args: { where: { id: string } }) => {
        const person = roster.find((p) => p.id === args.where.id)
        if (person) person.lastAt = ++tick
        return person
      },
    },
    order: {
      findUnique: async (args: { where: { reference: string }; select: Record<string, unknown> }) => {
        if (dbDown) throw new Error('connection refused')
        selects.push(args.select)
        return orders[args.where.reference] ?? null
      },
    },
  } as unknown as PrismaService
  return { support: new SupportService(mailer, config, prisma), mails, selects }
}

const briefOf = (mails: Mail[]) => mails.find((m) => m.subject.startsWith('[Staff brief]'))!
const ticketOf = (mails: Mail[]) => mails.find((m) => !m.subject.startsWith('[Staff brief]'))!

test('a report goes to the support inbox, kind first in the subject', async () => {
  const { support, mails } = service({})
  assert.deepEqual(await support.report(report), { sent: true })
  assert.equal(ticketOf(mails).to, 'support@jkbkdatahub.com')
  assert.equal(ticketOf(mails).subject, '[Not delivered] JDC-884120384, Ama Mensah (0241234567)')
  assert.match(ticketOf(mails).text, /I paid for 5GB/)
})

test('replying reaches the client, not the support inbox', () => {
  assert.equal(supportMail('support@jkbkdatahub.com', report).replyTo, 'ama@example.com')
})

test('with no email there is no Reply-To of the client, and the email says to call', () => {
  assert.equal('replyTo' in supportMail('support@jkbkdatahub.com', { ...report, email: undefined }), false)
  assert.match(supportBrief('staff@example.com', { ...report, email: undefined }).text, /Call or text them/)
})

test('SUPPORT_INBOX overrides where reports go', async () => {
  const { support, mails } = service({ SUPPORT_INBOX: 'desk@example.com' })
  await support.report(report)
  assert.equal(mails[0].to, 'desk@example.com')
})

test('a filled-in hidden field sends nothing and still answers as sent', async () => {
  const { support, mails } = service({})
  assert.deepEqual(await support.report({ ...report, website: 'http://spam.example' }), { sent: true })
  assert.equal(mails.length, 0)
})

test('a report that could not be sent is an error, never a silent success', async () => {
  const { support } = service({}, false)
  await assert.rejects(support.report(report), /could not send your report/)
})

test('what the client typed cannot inject markup or a subject header', () => {
  const mail = supportMail('support@jkbkdatahub.com', {
    ...report,
    name: 'Ama\r\nBcc: someone@example.com',
    message: '<script>alert(1)</script> and more words',
  })
  assert.equal(/[\r\n]/.test(mail.subject), false)
  assert.equal(mail.html.includes('<script>'), false)
})

test('a signed-in reporter is named from their token', () => {
  const mail = supportBrief('staff@example.com', report, {
    id: 'u1',
    role: 'agent',
    referralCode: 'KWAME77',
    phone: '0200000000',
    name: 'Kwame',
  })
  assert.match(mail.text, /Signed in as: Kwame \(agent, code KWAME77, 0200000000\)/)
})

test('the per-message Reply-To wins over the default support one', async () => {
  const original = globalThis.fetch
  let body: Record<string, unknown> = {}
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    body = JSON.parse(init.body)
    return new Response('{}', { status: 200 })
  }) as never
  try {
    const config = { get: (key: string) => ({ RESEND_API_KEY: 're_test' })[key] } as never
    await new MailerService(config).send(supportMail('support@jkbkdatahub.com', report))
  } finally {
    globalThis.fetch = original
  }
  assert.equal(body.reply_to, 'ama@example.com')
  assert.deepEqual(body.to, ['support@jkbkdatahub.com'])
})


// ── Verification: nothing is emailed for a reference that does not check out ──

test('a reference with the buyer\'s number goes through, and the email says it was checked', async () => {
  const { support, mails } = service({})
  await support.report(report)
  assert.match(briefOf(mails).text, /Checked: the reference and the number they gave match this order/)
  assert.match(briefOf(mails).text, /Bundle: MTN 5GB/)
  assert.match(briefOf(mails).text, /Status: Delivered/)
  assert.match(briefOf(mails).text, /Paid: GHS 21.62/)
})

test('the number the bundle was sent to also counts, in any format', async () => {
  const { support, mails } = service({}, true, {
    [delivered.reference]: { ...delivered, buyerPhone: '0200000000', recipient: '233241234567' },
  })
  await support.report(report)
  assert.match(briefOf(mails).text, /not the buyer's/)
})

test('a reference that does not exist is refused, and nothing is sent', async () => {
  const { support, mails } = service({})
  await assert.rejects(support.report({ ...report, reference: 'JDC-000000000' }), /could not match that reference/)
  assert.equal(mails.length, 0)
})

test('a real reference with somebody else\'s number is refused with the same words', async () => {
  const { support, mails } = service({})
  const wrongNumber = support.report({ ...report, phone: '0509999999' })
  await assert.rejects(wrongNumber, (error: Error & { code?: string; status?: number }) => {
    assert.equal(error.code, 'ORDER_NOT_MATCHED')
    assert.equal(error.status, 404)
    return true
  })
  const noSuchOrder = await support.report({ ...report, reference: 'JDC-000000000' }).catch((e: Error) => e)
  const wrongPair = await support.report({ ...report, phone: '0509999999' }).catch((e: Error) => e)
  // Telling these apart would confirm which references are real.
  assert.equal((noSuchOrder as Error).message, (wrongPair as Error).message)
  assert.equal(mails.length, 0)
})

test('an agent can report an order they sold, even though the buyer is someone else', async () => {
  const { support, mails } = service({})
  await support.report(
    { ...report, phone: '0200000000' },
    { id: 'u1', role: 'agent', referralCode: 'KWAME77', phone: '0200000000', name: 'Kwame' },
  )
  assert.match(briefOf(mails).text, /reported by the agent who sold this order/)
})

test('another agent cannot report that order', async () => {
  const { support, mails } = service({})
  await assert.rejects(
    support.report(
      { ...report, phone: '0200000000' },
      { id: 'u2', role: 'agent', referralCode: 'OTHER99', phone: '0200000000', name: 'Esi' },
    ),
    /could not match that reference/,
  )
  assert.equal(mails.length, 0)
})

test('a problem about an order needs the reference, even when the form is bypassed', async () => {
  const { support, mails } = service({})
  await assert.rejects(support.report({ ...report, reference: undefined }), /need the order reference/)
  assert.equal(mails.length, 0)
})

test('a payment problem may be reported without a reference, and the email says nothing was checked', async () => {
  const { support, mails } = service({})
  await support.report({ ...report, kind: 'payment', reference: undefined })
  assert.match(briefOf(mails).text, /nothing here has been checked against an order/)
})

test('an account problem needs no reference and carries no order warning', async () => {
  const { support, mails } = service({})
  await support.report({ ...report, kind: 'account', reference: undefined })
  assert.equal(/checked against an order/.test(briefOf(mails).text), false)
})

test('if the order cannot be checked, the report is refused rather than sent unchecked', async () => {
  const { support, mails } = service({}, true, {}, true)
  await assert.rejects(support.report(report), /could not check that order/)
  assert.equal(mails.length, 0)
})

test('the voucher serial and PIN are never read, so they cannot end up in an email', async () => {
  const { support, selects } = service({})
  await support.report(report)
  assert.equal('voucherPin' in selects[0], false)
  assert.equal('voucherSerial' in selects[0], false)
})

// ── What the email says ──

test('the email carries one-tap call and WhatsApp links, with the Ghana number converted', async () => {
  const { support, mails } = service({})
  await support.report(report)
  assert.match(briefOf(mails).html, /href="tel:0241234567"/)
  assert.match(briefOf(mails).html, /href="https:\/\/wa\.me\/233241234567\?text=/)
  assert.match(briefOf(mails).html, /Email them/)
})

test('with no email address there is no "Email them" button', async () => {
  const { support, mails } = service({})
  await support.report({ ...report, email: undefined })
  assert.equal(/Email them/.test(mails[0].html), false)
})

test('the staff brief links to the report in the support inbox', async () => {
  const { support, mails } = service({ PUBLIC_APP_URL: 'https://app.example.com' })
  await support.report(report)
  const brief = briefOf(mails)
  assert.match(brief.html, /https:\/\/app\.example\.com\/desk\/tk\d+/)
  assert.match(brief.text, /OPEN THIS REPORT: https:\/\/app\.example\.com\/desk\//)
  assert.doesNotMatch(brief.html, /\/admin\/orders/)
})

test('every report is kept as a ticket, assigned to whoever is on duty', async () => {
  tickets.length = 0
  const roster = [{ id: 'k', name: 'Kofi', email: 'kofi@example.com', lastAt: null }]
  const { support } = service({}, true, undefined, false, roster)
  await support.report({ ...report, message: 'Nothing arrived at all, please help.' })
  assert.equal(tickets.length, 1)
  assert.equal(tickets[0].assignedToId, 'k')
  assert.equal(tickets[0].phone, '0241234567')
  assert.match(String(tickets[0].message), /Nothing arrived/)
})

test('a ticket that cannot be saved never fails the report', async () => {
  const { support, mails } = service({})
  ;(support as unknown as { prisma: { supportTicket: { create: () => Promise<never> } } }).prisma.supportTicket.create = async () => {
    throw new Error('db down')
  }
  assert.deepEqual(await support.report(report), { sent: true })
  assert.equal(ticketOf(mails).to, 'support@jkbkdatahub.com')
})

test('the colour follows the kind: money problems are red, others are not', () => {
  const money = supportMail('s@x.com', report)
  const other = supportMail('s@x.com', { ...report, kind: 'account', reference: undefined })
  assert.match(money.html, /#ef4444/)
  assert.equal(/#ef4444/.test(other.html), false)
})

test('a refund asked for on an order that did not fail says so', async () => {
  const { support, mails } = service({})
  await support.report({ ...report, kind: 'refund' })
  assert.match(briefOf(mails).text, /not marked failed/)
})

test('the ticket holds only what the customer said: nothing from our records, no buttons, no admin link', async () => {
  const { support, mails } = service({ PUBLIC_APP_URL: 'https://app.example.com' })
  await support.report({ ...report, kind: 'not_delivered', reference: delivered.reference, phone: delivered.buyerPhone })
  const ticket = ticketOf(mails)
  const everything = `${ticket.subject}\n${ticket.text}\n${ticket.html}`
  for (const secret of [/Sold through/i, /Platform operator/i, /With the supplier/i, /Open this order/i, /\/admin\//, /Checked:/, /wa\.me/, /tel:/, /Signed in as/i, /Staff/i, /CHECK FIRST/i, /Placed/]) {
    assert.doesNotMatch(everything, secret)
  }
  assert.match(ticket.text, /What you told us/)
  assert.equal(ticket.to, 'support@jkbkdatahub.com')
})

test('the staff brief goes to staff only, never to the help desk, and has no Reply-To', async () => {
  const { support, mails } = service({})
  await support.report(report)
  const brief = briefOf(mails)
  assert.equal(brief.to, 'staff@example.com')
  assert.equal('replyTo' in brief, false)
  assert.equal(mails.length, 2)
})

test('the help desk address is never a brief recipient, and without recipients no brief is sent', async () => {
  const a = service({ SUPPORT_BRIEF_TO: 'support@jkbkdatahub.com' })
  await a.support.report(report)
  assert.equal(a.mails.length, 1)
  const b = service({ SUPPORT_BRIEF_TO: '' })
  await b.support.report(report)
  assert.equal(b.mails.length, 1)
})

test('a brief that cannot be sent does not fail the report', async () => {
  const { support } = service({})
  ;(support as unknown as { mailer: { send: (m: Mail) => Promise<unknown> } }).mailer.send = async (m: Mail) => {
    if (m.subject.startsWith('[Staff brief]')) throw new Error('boom')
    return { sent: true }
  }
  assert.deepEqual(await support.report(report), { sent: true })
})

test('reports take turns between the people on duty', async () => {
  const roster = [
    { id: 'a', name: 'Abena', email: 'abena@example.com', lastAt: null },
    { id: 'k', name: 'Kofi', email: 'kofi@example.com', lastAt: null },
    { id: 'y', name: 'Yaw', email: 'yaw@example.com', lastAt: null },
  ]
  const { support, mails } = service({}, true, undefined, false, roster)
  for (let i = 0; i < 4; i++) await support.report(report)
  assert.deepEqual(
    mails.filter((m) => m.subject.startsWith('[Staff brief]')).map((m) => m.to),
    ['abena@example.com', 'kofi@example.com', 'yaw@example.com', 'abena@example.com'],
  )
})

test('the brief names who is handling it, and goes only to them', async () => {
  const roster = [{ id: 'k', name: 'Kofi', email: 'kofi@example.com', lastAt: null }]
  const { support, mails } = service({ SUPPORT_BRIEF_TO: 'fallback@example.com' }, true, undefined, false, roster)
  await support.report(report)
  const briefs = mails.filter((m) => m.subject.startsWith('[Staff brief]'))
  assert.equal(briefs.length, 1)
  assert.equal(briefs[0].to, 'kofi@example.com')
  assert.match(briefs[0].text, /Handled by: Kofi/)
})

test('nobody on duty: the fallback list gets the brief', async () => {
  const { support, mails } = service({ SUPPORT_BRIEF_TO: 'a@example.com, b@example.com' })
  await support.report(report)
  assert.deepEqual(
    mails.filter((m) => m.subject.startsWith('[Staff brief]')).map((m) => m.to),
    ['a@example.com', 'b@example.com'],
  )
})

test('the ticket never says who is handling it', async () => {
  const roster = [{ id: 'k', name: 'Kofi', email: 'kofi@example.com', lastAt: null }]
  const { support, mails } = service({}, true, undefined, false, roster)
  await support.report(report)
  assert.doesNotMatch(ticketOf(mails).text + ticketOf(mails).html, /Kofi|Handled by/)
})
