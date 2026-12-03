import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MailerService, type Mail } from '../mail/mailer.service'
import { SupportService, supportMail, type IssueReport } from './support.service'

const report: IssueReport = {
  kind: 'not_delivered',
  name: 'Ama Mensah',
  phone: '0241234567',
  email: 'ama@example.com',
  reference: 'jdc-884120384',
  message: 'I paid for 5GB an hour ago and nothing has arrived.',
}

function service(env: Record<string, string | undefined>, sent = true) {
  const mails: Mail[] = []
  const mailer = {
    send: async (mail: Mail) => {
      mails.push(mail)
      return sent ? { sent: true } : { sent: false, reason: 'down' }
    },
  } as unknown as MailerService
  const config = { get: (key: string) => env[key] } as never
  return { support: new SupportService(mailer, config), mails }
}

test('a report goes to the support inbox, kind first in the subject', async () => {
  const { support, mails } = service({})
  assert.deepEqual(await support.report(report), { sent: true })
  assert.equal(mails.length, 1)
  assert.equal(mails[0].to, 'support@jkbkdatahub.com')
  assert.equal(mails[0].subject, '[Not delivered] JDC-884120384, Ama Mensah (0241234567)')
  assert.match(mails[0].text, /I paid for 5GB/)
})

test('replying reaches the client, not the support inbox', () => {
  assert.equal(supportMail('support@jkbkdatahub.com', report).replyTo, 'ama@example.com')
})

test('with no email there is no Reply-To of the client, and the email says to call', () => {
  const mail = supportMail('support@jkbkdatahub.com', { ...report, email: undefined })
  assert.equal('replyTo' in mail, false)
  assert.match(mail.text, /Call or text them/)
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
  const mail = supportMail('support@jkbkdatahub.com', report, {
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
