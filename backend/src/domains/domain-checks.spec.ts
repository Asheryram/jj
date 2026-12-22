import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  checkOwnership,
  checkServing,
  isPublicAddress,
  newVerifyToken,
  relativeHost,
  verifyRecordName,
  zoneOf,
} from './domain-checks'

const MARKER = 'name="jkbk-platform"'
const PAGE = `<html><head><meta ${MARKER} content="1"></head><body></body></html>`

test('tokens are unique and carry the verify prefix', () => {
  const a = newVerifyToken()
  const b = newVerifyToken()
  assert.match(a, /^jkbk-verify=[0-9a-f]{32}$/)
  assert.notEqual(a, b)
  assert.equal(verifyRecordName('kofidata.com'), '_jkbk-verify.kofidata.com')
})

test('private, loopback, link-local and metadata addresses are never public', () => {
  for (const ip of [
    '127.0.0.1', '10.1.2.3', '172.16.0.9', '172.31.255.1', '192.168.1.1', '169.254.169.254',
    '100.64.0.1', '0.0.0.0', '224.0.0.1', '::1', '::', 'fe80::1', 'fc00::1', 'fd12:3456::1',
    '::ffff:10.0.0.1', '::ffff:127.0.0.1',
  ]) {
    assert.equal(isPublicAddress(ip), false, `${ip} must be refused`)
  }
  for (const ip of ['1.1.1.1', '8.8.8.8', '76.76.21.21', '2606:4700:4700::1111']) {
    assert.equal(isPublicAddress(ip), true, `${ip} must be allowed`)
  }
  assert.equal(isPublicAddress('not-an-ip'), false)
})

test('the zone guess and the short host names a registrar wants', () => {
  assert.equal(zoneOf('kofidata.com'), 'kofidata.com')
  assert.equal(zoneOf('shop.kofidata.com'), 'kofidata.com')
  assert.equal(zoneOf('kofi.com.gh'), 'kofi.com.gh')
  assert.equal(zoneOf('shop.kofi.com.gh'), 'kofi.com.gh')
  assert.equal(relativeHost('_jkbk-verify.kofidata.com', 'kofidata.com'), '_jkbk-verify')
  assert.equal(relativeHost('_jkbk-verify.shop.kofidata.com', 'shop.kofidata.com'), '_jkbk-verify.shop')
  assert.equal(relativeHost('kofidata.com', 'kofidata.com'), '@')
  assert.equal(relativeHost('shop.kofidata.com', 'shop.kofidata.com'), 'shop')
})

// ── ownership ──────────────────────────────────────────────────────────────

const TOKEN = 'jkbk-verify=abc123'

test('ownership passes on a matching TXT record, however the registrar stores it', async () => {
  assert.deepEqual(await checkOwnership('k.com', TOKEN, async () => [[TOKEN]]), { ok: true })
  assert.deepEqual(await checkOwnership('k.com', TOKEN, async () => [['other'], [TOKEN]]), { ok: true })
  assert.deepEqual(await checkOwnership('k.com', TOKEN, async () => [['jkbk-verify=', 'abc123']]), { ok: true })
  assert.deepEqual(await checkOwnership('k.com', TOKEN, async () => [[`"${TOKEN}"`]]), { ok: true })
  assert.deepEqual(await checkOwnership('k.com', TOKEN, async () => [[`  ${TOKEN} `]]), { ok: true })
})

test('ownership fails, in plain words, for a missing record, a wrong code and a broken lookup', async () => {
  const missing = await checkOwnership('k.com', TOKEN, async () => {
    throw Object.assign(new Error('x'), { code: 'ENOTFOUND' })
  })
  assert.equal(missing.ok, false)
  assert.match(!missing.ok ? missing.note : '', /_jkbk-verify\.k\.com/)

  const wrong = await checkOwnership('k.com', TOKEN, async () => [['jkbk-verify=someoneelse']])
  assert.equal(wrong.ok, false)
  assert.match(!wrong.ok ? wrong.note : '', /not the code shown/)

  // Another agent's published code is not ours: a prefix or a substring is not a match.
  assert.equal((await checkOwnership('k.com', TOKEN, async () => [[`${TOKEN}extra`]])).ok, false)
  assert.equal((await checkOwnership('k.com', TOKEN, async () => [[`x ${TOKEN}`]])).ok, false)

  const broken = await checkOwnership('k.com', TOKEN, async () => {
    throw Object.assign(new Error('x'), { code: 'ESERVFAIL' })
  })
  assert.equal(broken.ok, false)
  assert.match(!broken.ok ? broken.note : '', /try again/)
})

// ── serving ────────────────────────────────────────────────────────────────

const hopsOf =
  (...responses: ({ status: number; location?: string | null; body?: string } | Error)[]) =>
  async (url: URL) => {
    const next = responses.shift()
    if (!next) throw new Error(`unexpected request to ${url.href}`)
    if (next instanceof Error) throw next
    return { status: next.status, location: next.location ?? null, body: next.body ?? '' }
  }

const failure = (code: string) => Object.assign(new Error(code), { code })

test('serving passes for a 2xx page on that name that carries the marker', async () => {
  assert.deepEqual(await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 200, body: PAGE }) }), { ok: true })
})

test('serving follows a redirect that stays on the same name', async () => {
  const result = await checkServing('k.com', MARKER, {
    fetchHop: hopsOf({ status: 301, location: '/en/' }, { status: 200, body: PAGE }),
  })
  assert.deepEqual(result, { ok: true })
})

test('some other website answering is not us', async () => {
  const result = await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 200, body: '<html>Welcome to nginx</html>' }) })
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.note : '', /another site/)
})

test('a registrar forwarding the name to our site is not the domain serving it', async () => {
  const result = await checkServing('k.com', MARKER, {
    fetchHop: hopsOf({ status: 302, location: 'https://app.jkbkdatahub.com/s/KOFI' }),
  })
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.note : '', /sends visitors on to app\.jkbkdatahub\.com/)
})

test('a redirect to the www form is called out, not silently accepted', async () => {
  const result = await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 301, location: 'https://www.k.com/' }) })
  assert.equal(result.ok, false)
  assert.match(!result.ok ? result.note : '', /www\.k\.com/)
})

test('text from a remote redirect is reduced to a hostname before it is shown', async () => {
  const result = await checkServing('k.com', MARKER, {
    fetchHop: hopsOf({ status: 302, location: 'https://evil.example/<script>alert(1)</script>' }),
  })
  assert.equal(result.ok, false)
  assert.doesNotMatch(!result.ok ? result.note : '', /[<>]/)
})

test('redirect loops, plain-http hops and errors are refused', async () => {
  const loop = await checkServing('k.com', MARKER, {
    fetchHop: hopsOf(...Array.from({ length: 6 }, () => ({ status: 302, location: '/again' }))),
  })
  assert.match(!loop.ok ? loop.note : '', /too many times/)

  const http = await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 302, location: 'http://k.com/' }) })
  assert.match(!http.ok ? http.note : '', /non-secure/)

  const missing = await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 404, body: PAGE }) })
  assert.match(!missing.ok ? missing.note : '', /404/)

  const noLocation = await checkServing('k.com', MARKER, { fetchHop: hopsOf({ status: 302 }) })
  assert.equal(noLocation.ok, false)
})

test('network failures become plain words, and a private address is named as such', async () => {
  const cases: [string, RegExp][] = [
    ['ENOTFOUND', /does not point anywhere yet/],
    ['EBLOCKED', /private address/],
    ['ECONNREFUSED', /did not answer/],
    ['ETIMEDOUT', /did not answer/],
    ['ERR_TLS_CERT_ALTNAME_INVALID', /valid certificate/],
    ['DEPTH_ZERO_SELF_SIGNED_CERT', /valid certificate/],
    ['SOMETHING_ELSE', /could not reach/],
  ]
  for (const [code, expected] of cases) {
    const result = await checkServing('k.com', MARKER, { fetchHop: hopsOf(failure(code)) })
    assert.equal(result.ok, false, code)
    assert.match(!result.ok ? result.note : '', expected, code)
  }
})
