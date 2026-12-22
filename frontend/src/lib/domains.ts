import type { MyDomainStatus } from './api'

const isLive = (d: MyDomainStatus) => d.allowed && d.active

/** An agent's live domains, their own first: the address they would choose to share. */
export function liveDomains(list: MyDomainStatus[]): MyDomainStatus[] {
  return list.filter(isLive).sort((a, b) => (a.mode === b.mode ? 0 : a.mode === 'custom' ? -1 : 1))
}

/**
 * The one domain a single-slot place (the dashboard banner, the share button)
 * should talk about: a live one if there is any, otherwise whichever the agent
 * is still setting up, their own before our subdomain.
 */
export function primaryDomain(list: MyDomainStatus[]): MyDomainStatus | null {
  return liveDomains(list)[0] ?? list.find((d) => d.mode === 'custom') ?? list[0] ?? null
}
