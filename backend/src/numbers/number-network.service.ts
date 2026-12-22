import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { Network } from '@prisma/client'

export type NetworkLookup = { kind: 'network'; network: Network; carrier: string } | { kind: 'unknown' }

const THIRTY_DAYS = 30 * 24 * 60 * 60 * 1000
const CACHE_LIMIT = 20_000
/** After "out of credits", stop asking for this long. Every sale carries on without the check. */
const OUT_OF_CREDIT_PAUSE = 60 * 60 * 1000

/** Veriphone names carriers in words, so match on the words that identify each one. */
export function networkFromCarrier(carrier: string): Network | null {
  if (/\bmtn\b/i.test(carrier)) return 'MTN'
  if (/telecel|vodafone/i.test(carrier)) return 'Telecel'
  if (/airtel|tigo|\bat\b|\bat ghana\b|millicom/i.test(carrier)) return 'AirtelTigo'
  return null
}

/**
 * Which network a Ghana number is on **today**, ported or not, asked of
 * Veriphone's current-carrier lookup (`mode=current`, the one that sees past
 * number portability; the standard lookup only reflects who the number was
 * issued to).
 *
 * It is a check on the buyer's behalf and never a dependency of the sale:
 *
 *  · No key, no credit (HTTP 402), a timeout, an error or a carrier we do not
 *    recognise all answer `unknown`, and the caller lets the buyer carry on.
 *  · Out of credit pauses lookups for an hour, instead of failing on every sale.
 *  · Each lookup costs money and the endpoint is public, so there is a daily
 *    ceiling (`VERIPHONE_DAILY_LIMIT`, default 300) as well as the IP throttle.
 *  · Definite answers are remembered for 30 days (in memory: a restart only
 *    costs a fresh lookup).
 */
@Injectable()
export class NumberNetworkService {
  private readonly log = new Logger(NumberNetworkService.name)
  private readonly cache = new Map<string, { value: NetworkLookup; at: number }>()
  private pausedUntil = 0
  private day = ''
  private usedToday = 0

  constructor(private readonly config: ConfigService) {}

  async lookup(phone: string, now = Date.now()): Promise<NetworkLookup> {
    const key = this.config.get<string>('VERIPHONE_API_KEY')
    if (!key || !/^0\d{9}$/.test(phone)) return { kind: 'unknown' }

    const hit = this.cache.get(phone)
    if (hit && now - hit.at < THIRTY_DAYS) return hit.value

    if (now < this.pausedUntil) return { kind: 'unknown' }

    const today = new Date(now).toISOString().slice(0, 10)
    if (today !== this.day) {
      this.day = today
      this.usedToday = 0
    }
    const limit = Number(this.config.get<string>('VERIPHONE_DAILY_LIMIT') ?? 300)
    if (this.usedToday >= limit) return { kind: 'unknown' }
    this.usedToday += 1

    try {
      const response = await fetch(
        `https://api.veriphone.io/v3/verify?phone=${encodeURIComponent(`+233${phone.slice(1)}`)}&mode=current`,
        { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(4_000) },
      )
      if (response.status === 402) {
        this.pausedUntil = now + OUT_OF_CREDIT_PAUSE
        this.log.error('Veriphone is out of credit: network checks are paused for an hour, sales are unaffected')
        return { kind: 'unknown' }
      }
      if (!response.ok) {
        this.log.warn(`Veriphone answered HTTP ${response.status}`)
        return { kind: 'unknown' }
      }
      const body = (await response.json().catch(() => ({}))) as { phone_valid?: boolean; carrier?: string }
      if (!body.phone_valid || !body.carrier) return { kind: 'unknown' }

      const network = networkFromCarrier(body.carrier)
      if (!network) {
        this.log.warn(`Veriphone carrier "${body.carrier}" is not one we recognise, so no network check was made`)
        return { kind: 'unknown' }
      }
      const value: NetworkLookup = { kind: 'network', network, carrier: body.carrier }
      if (this.cache.size >= CACHE_LIMIT) this.cache.delete(this.cache.keys().next().value as string)
      this.cache.set(phone, { value, at: now })
      return value
    } catch (error) {
      this.log.warn(`Veriphone lookup failed: ${String(error)}`)
      return { kind: 'unknown' }
    }
  }
}
