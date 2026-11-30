import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MailerService } from './mailer.service'

function mailer(env: Record<string, string | undefined>) {
  const config = { get: (key: string) => env[key] } as never
  return new MailerService(config)
}

const mail = { to: 'agent@example.com', subject: 'Hi', text: 'hi', html: '<p>hi</p>' }

async function sentBody(env: Record<string, string | undefined>) {
  const original = globalThis.fetch
  let body: Record<string, unknown> = {}
  globalThis.fetch = (async (_url: string, init: { body: string }) => {
    body = JSON.parse(init.body)
    return new Response(JSON.stringify({ id: 'x' }), { status: 200 })
  }) as never
  try {
    await mailer({ RESEND_API_KEY: 're_test', MAIL_FROM: 'JKBK <support@contact.jkbkdatahub.com>', ...env }).send(mail)
  } finally {
    globalThis.fetch = original
  }
  return body
}

test('replies go to the real support inbox by default', async () => {
  const body = await sentBody({})
  assert.equal(body.reply_to, 'JKBK Data Hub Support <support@jkbkdatahub.com>')
  assert.equal(body.from, 'JKBK <support@contact.jkbkdatahub.com>')
})

test('MAIL_REPLY_TO overrides the default', async () => {
  assert.equal((await sentBody({ MAIL_REPLY_TO: 'help@jkbkdatahub.com' })).reply_to, 'help@jkbkdatahub.com')
})

test('MAIL_REPLY_TO=none sends without a Reply-To', async () => {
  assert.equal('reply_to' in (await sentBody({ MAIL_REPLY_TO: 'none' })), false)
})
