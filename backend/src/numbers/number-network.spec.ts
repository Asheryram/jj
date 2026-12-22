import assert from 'node:assert/strict'
import { afterEach, test } from 'node:test'
import { NumberNetworkService, networkFromCarrier } from './number-network.service'

const realFetch = globalThis.fetch
afterEach(() => {
  globalThis.fetch = realFetch
})

function service(env: Record<string, string | undefined> = { VERIPHONE_API_KEY: 'k' }) {
  return new NumberNetworkService({ get: (key: string) => env[key] } as never)
}
function reply(status: number, body: unknown, calls: string[] = []) {
  globalThis.fetch = (async (url: string | URL, init?: RequestInit) => {
    calls.push(`${String(url)}|${(init?.headers as Record<string, string>)?.Authorization}`)
    return new Response(JSON.stringify(body), { status })
  }) as typeof fetch
  return calls
}

test('carrier names map to our three networks', () => {
  assert.equal(networkFromCarrier('MTN Ghana'), 'MTN')
  assert.equal(networkFromCarrier('Telecel Ghana'), 'Telecel')
  assert.equal(networkFromCarrier('Vodafone Ghana'), 'Telecel')
  assert.equal(networkFromCarrier('AirtelTigo'), 'AirtelTigo')
  assert.equal(networkFromCarrier('Some Other Carrier'), null)
})

test('asks for the current carrier, with the key in a header and the number in international form', async () => {
  const calls = reply(200, { phone_valid: true, carrier: 'MTN Ghana' })
  const result = await service().lookup('0244118820')
  assert.deepEqual(result, { kind: 'network', network: 'MTN', carrier: 'MTN Ghana' })
  assert.match(calls[0], /phone=%2B233244118820&mode=current\|Bearer k$/)
})

test('a repeat number is answered from memory, not paid for again', async () => {
  const calls = reply(200, { phone_valid: true, carrier: 'Telecel Ghana' })
  const s = service()
  await s.lookup('0201234567')
  await s.lookup('0201234567')
  assert.equal(calls.length, 1)
})

test('out of credit (402) means unknown, and pauses lookups for an hour', async () => {
  const calls = reply(402, { message: 'payment required' })
  const s = service()
  assert.deepEqual(await s.lookup('0244000001', 1_000), { kind: 'unknown' })
  assert.deepEqual(await s.lookup('0244000002', 2_000), { kind: 'unknown' })
  assert.equal(calls.length, 1)
  reply(200, { phone_valid: true, carrier: 'MTN Ghana' }, calls)
  assert.equal((await s.lookup('0244000003', 1_000 + 61 * 60 * 1000)).kind, 'network')
})

test('no key, an error, a timeout, an invalid number or an unknown carrier never block: all unknown', async () => {
  assert.deepEqual(await service({}).lookup('0244118820'), { kind: 'unknown' })
  reply(500, {})
  assert.deepEqual(await service().lookup('0244118820'), { kind: 'unknown' })
  globalThis.fetch = (async () => {
    throw new Error('timeout')
  }) as typeof fetch
  assert.deepEqual(await service().lookup('0244118820'), { kind: 'unknown' })
  reply(200, { phone_valid: false, carrier: 'MTN Ghana' })
  assert.deepEqual(await service().lookup('0244118820'), { kind: 'unknown' })
  reply(200, { phone_valid: true, carrier: 'Unheard Of Telecom' })
  assert.deepEqual(await service().lookup('0244118820'), { kind: 'unknown' })
})

test('a daily ceiling stops paying for lookups, and the sale carries on', async () => {
  const calls = reply(200, { phone_valid: true, carrier: 'MTN Ghana' })
  const s = service({ VERIPHONE_API_KEY: 'k', VERIPHONE_DAILY_LIMIT: '2' })
  await s.lookup('0244000001')
  await s.lookup('0244000002')
  assert.deepEqual(await s.lookup('0244000003'), { kind: 'unknown' })
  assert.equal(calls.length, 2)
})
