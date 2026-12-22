import { randomBytes } from 'node:crypto'
import dns from 'node:dns'
import https from 'node:https'
import { BlockList, isIP, type LookupFunction } from 'node:net'

/**
 * Everything here uses plain DNS and plain HTTPS, nothing about whichever host
 * the frontend happens to run on, so moving hosts changes configuration, not
 * code.
 */

/** The DNS label an agent publishes their proof at: `_jkbk-verify.<their domain>`. */
export const VERIFY_LABEL = '_jkbk-verify'

export type CheckResult = { ok: true } | { ok: false; note: string }

export function newVerifyToken(): string {
  return `jkbk-verify=${randomBytes(16).toString('hex')}`
}

export function verifyRecordName(domain: string): string {
  return `${VERIFY_LABEL}.${domain}`
}

/**
 * A reasonable domain shape: labels of letters/digits/hyphens (never starting
 * or ending with one), at least one dot, a letters-only TLD of 2+ characters.
 */
export const DOMAIN_SHAPE = /^(?!-)[a-z0-9-]{1,63}(?<!-)(\.(?!-)[a-z0-9-]{1,63}(?<!-))*\.[a-z]{2,}$/i

/** Top-level names that can never be a real, public shop address. */
export const BLOCKED_TLDS = new Set([
  'local', 'localhost', 'internal', 'lan', 'home', 'corp', 'test', 'example', 'invalid', 'onion', 'arpa',
])

/** Second-level names under a country code (`com.gh`, `co.uk`), so the registrable zone is the last THREE labels. */
const COUNTRY_SECOND_LEVELS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'sch'])

/**
 * Best guess at where the agent's DNS zone starts, only to show them the host
 * name to type at their registrar (`_jkbk-verify` rather than the full name).
 * A guess, and the full name is always shown too, so a wrong guess costs a
 * glance, never a failure.
 */
export function zoneOf(domain: string): string {
  const labels = domain.split('.')
  if (labels.length <= 2) return domain
  const tld = labels[labels.length - 1]
  const second = labels[labels.length - 2]
  const take = tld.length === 2 && COUNTRY_SECOND_LEVELS.has(second) ? 3 : 2
  return labels.slice(-take).join('.')
}

/** The host to type at the registrar: the name with the zone taken off, or `@` for the zone itself. */
export function relativeHost(name: string, domain: string): string {
  const zone = zoneOf(domain)
  if (name === zone) return '@'
  return name.endsWith(`.${zone}`) ? name.slice(0, -(zone.length + 1)) : name
}

// ── Never connect to our own network on an agent's say-so ──────────────────

const privateRanges = new BlockList()
for (const [net, prefix] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.168.0.0', 16], ['198.18.0.0', 15],
  ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 4], ['240.0.0.0', 4],
] as const) {
  privateRanges.addSubnet(net, prefix, 'ipv4')
}
for (const [net, prefix] of [
  ['::', 128], ['::1', 128], ['64:ff9b::', 96], ['100::', 64],
  ['2001:db8::', 32], ['fc00::', 7], ['fe80::', 10], ['ff00::', 8],
] as const) {
  privateRanges.addSubnet(net, prefix, 'ipv6')
}

/** False for loopback, private, link-local, metadata-service and other non-public addresses. */
export function isPublicAddress(address: string): boolean {
  const family = isIP(address)
  if (family === 0) return false
  return !privateRanges.check(address, family === 4 ? 'ipv4' : 'ipv6')
}

/**
 * The domain is typed in by an agent, and we connect to it from inside our own
 * network, so a domain that resolves to a private address would let an agent
 * make this server probe things only it can reach. Resolving and judging the
 * address in the same lookup the connection then uses (not a separate check
 * beforehand) also closes the "resolves public once, private the next time"
 * trick. Any private answer among several refuses the lot.
 */
const guardedLookup: LookupFunction = (hostname, options, callback) => {
  dns.lookup(hostname, { ...options, all: true }, (error, addresses) => {
    const done = callback as unknown as (error: NodeJS.ErrnoException | null, address?: unknown, family?: number) => void
    if (error) return done(error)
    const list = addresses as dns.LookupAddress[]
    if (list.length === 0 || list.some((entry) => !isPublicAddress(entry.address))) {
      return done(Object.assign(new Error('blocked address'), { code: 'EBLOCKED' }) as NodeJS.ErrnoException)
    }
    if (options.all) return done(null, list)
    done(null, list[0].address, list[0].family)
  })
}

// ── Ownership: a TXT record only the domain's real owner can publish ───────

type TxtLookup = (name: string) => Promise<string[][]>

const publicResolver = new dns.promises.Resolver({ timeout: 4000, tries: 2 })
publicResolver.setServers(['1.1.1.1', '8.8.8.8'])

/**
 * Asks public resolvers directly rather than whatever the host's own resolver
 * happens to cache: a name looked up before the agent added the record would
 * otherwise keep answering "not found" for the length of the negative-cache
 * TTL. Falls back to the system resolver if the public ones cannot be reached.
 */
const defaultTxtLookup: TxtLookup = async (name) => {
  try {
    return await publicResolver.resolveTxt(name)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') throw error
    return dns.promises.resolveTxt(name)
  }
}

export async function checkOwnership(
  domain: string,
  token: string,
  lookup: TxtLookup = defaultTxtLookup,
): Promise<CheckResult> {
  const name = verifyRecordName(domain)
  let records: string[][]
  try {
    records = await lookup(name)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOTFOUND' || code === 'ENODATA') {
      return {
        ok: false,
        note: `We can't see the TXT record at ${name} yet. DNS changes can take a while to spread, we keep checking.`,
      }
    }
    return { ok: false, note: 'We could not look up your DNS just now. We will try again shortly.' }
  }

  // A long value arrives in 255-byte pieces, and some registrars keep the
  // quotes the agent pasted around it; both are the same record.
  const values = records.map((chunks) => chunks.join('').trim().replace(/^"(.*)"$/, '$1').trim())
  if (values.includes(token)) return { ok: true }
  return {
    ok: false,
    note: `There is a TXT record at ${name}, but it is not the code shown here. Copy the value exactly, with nothing added.`,
  }
}

// ── Serving: does the domain actually reach this app ───────────────────────

const MAX_BODY_BYTES = 128 * 1024
const MAX_REDIRECTS = 3

interface Hop {
  status: number
  location: string | null
  body: string
}

function getOnce(url: URL, timeoutMs: number): Promise<Hop> {
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        protocol: 'https:',
        hostname: url.hostname,
        port: 443,
        path: `${url.pathname}${url.search}`,
        method: 'GET',
        lookup: guardedLookup,
        timeout: timeoutMs,
        headers: { 'user-agent': 'JKBK-DomainCheck/1', accept: 'text/html' },
      },
      (response) => {
        const status = response.statusCode ?? 0
        const location = typeof response.headers.location === 'string' ? response.headers.location : null
        if (status >= 300 && status < 400) {
          response.resume()
          resolve({ status, location, body: '' })
          return
        }
        const chunks: Buffer[] = []
        let size = 0
        response.on('data', (chunk: Buffer) => {
          chunks.push(chunk)
          size += chunk.length
          // The marker sits in <head>; there is no reason to read a whole page.
          if (size > MAX_BODY_BYTES) {
            resolve({ status, location, body: Buffer.concat(chunks).toString('utf8') })
            request.destroy()
          }
        })
        response.on('end', () => resolve({ status, location, body: Buffer.concat(chunks).toString('utf8') }))
        response.on('error', reject)
      },
    )
    request.on('timeout', () => request.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })))
    request.on('error', reject)
    request.end()
  })
}

/** Only what is safe to show back: a hostname, never remote text. */
function safeHost(host: string): string {
  return host.toLowerCase().replace(/[^a-z0-9.-]/g, '').slice(0, 80)
}

function describeNetworkError(domain: string, error: unknown): string {
  const code = (error as NodeJS.ErrnoException).code ?? ''
  if (code === 'EBLOCKED') return `${domain} points at a private address, not at us.`
  if (code === 'ENOTFOUND' || code === 'ENODATA' || code === 'EAI_AGAIN') {
    return `${domain} does not point anywhere yet. Add the record shown above and give DNS a while to spread.`
  }
  if (/CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY|ERR_TLS/i.test(code)) {
    return `${domain} reaches a server, but it has no valid certificate for this name yet. That usually clears by itself once the host issues one.`
  }
  if (code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ECONNRESET') {
    return `${domain} did not answer. We will try again.`
  }
  return `We could not reach ${domain} just now. We will try again.`
}

/**
 * Whether `https://<domain>/` is really this app's own frontend: a 2xx page, on
 * that same name (a registrar's "URL forwarding" to our site is not the domain
 * serving it), carrying the platform marker. The marker is the same on every
 * host and is not a secret; it is here to tell "points at us" from "points at
 * some other website", which a bare 200 cannot. Ownership is the TXT record's
 * job, not this one's.
 */
export async function checkServing(
  domain: string,
  marker: string,
  options: { timeoutMs?: number; fetchHop?: (url: URL, timeoutMs: number) => Promise<Hop> } = {},
): Promise<CheckResult> {
  const timeoutMs = options.timeoutMs ?? 10_000
  const fetchHop = options.fetchHop ?? getOnce
  let url = new URL(`https://${domain}/`)

  for (let hops = 0; hops <= MAX_REDIRECTS; hops += 1) {
    let hop: Hop
    try {
      hop = await fetchHop(url, timeoutMs)
    } catch (error) {
      return { ok: false, note: describeNetworkError(domain, error) }
    }

    if (hop.status >= 300 && hop.status < 400) {
      if (!hop.location) return { ok: false, note: `${domain} redirects somewhere we could not follow.` }
      let next: URL
      try {
        next = new URL(hop.location, url)
      } catch {
        return { ok: false, note: `${domain} redirects somewhere we could not follow.` }
      }
      if (next.hostname.toLowerCase() !== domain) {
        return {
          ok: false,
          note:
            `${domain} sends visitors on to ${safeHost(next.hostname)}. Remove that redirect, or ` +
            'request that address as your domain instead.',
        }
      }
      if (next.protocol !== 'https:' || (next.port && next.port !== '443')) {
        return { ok: false, note: `${domain} redirects to a non-secure address.` }
      }
      url = next
      continue
    }

    if (hop.status < 200 || hop.status >= 300) {
      return { ok: false, note: `${domain} answered with an error (${hop.status}), not a page.` }
    }
    if (!hop.body.includes(marker)) {
      return {
        ok: false,
        note: `${domain} answers, but another site is showing, it is not pointed at us yet.`,
      }
    }
    return { ok: true }
  }
  return { ok: false, note: `${domain} redirects too many times.` }
}
