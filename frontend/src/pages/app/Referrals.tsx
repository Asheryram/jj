import { useEffect, useState } from 'react'
import { useStore } from '../../state/store'
import { referralLinkFor, sellLinkFor } from '../../lib/origin'
import { cedis, longDate, shortDate } from '../../lib/format'
import { STATUS_LABEL, STATUS_TONE } from '../../lib/userStatus'
import { api, type MyDomainStatus } from '../../lib/api'
import { liveDomains } from '../../lib/domains'
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHead,
  CopyField,
  EmptyState,
  PageHead,
  StatTile,
  TableWrap,
  Td,
  TextInput,
  Th,
} from '../../components/ui'
import { GlobeIcon, SearchIcon, StoreIcon, UsersIcon, WhatsAppIcon } from '../../components/icons'


/** A recruit who hasn't sold in this long reads as gone quiet, not just "not today". */
const DORMANT_DAYS = 30

function daysSince(iso: string): number {
  return Math.floor((Date.now() - new Date(iso).getTime()) / 86_400_000)
}

/** FR-1.7, FR-5.1, FR-5.2, FR-5.4, FR-5.6, FR-5.7 */
export default function Referrals() {
  const { session, subAgents } = useStore()
  const [query, setQuery] = useState('')

  const [domains, setDomains] = useState<MyDomainStatus[]>([])
  useEffect(() => {
    let live = true
    api
      .myDomains()
      .then((result) => live && setDomains(result))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [])

  if (!session) return null

  // Two different links doing two different jobs.
  const sellLink = sellLinkFor(session.referralCode)
  const referralLink = referralLinkFor(session.referralCode)
  const liveList = liveDomains(domains)
  const domainLive = liveList.length > 0
  const domainUrl = liveList[0] ? `https://${liveList[0].domain}` : null

  const direct = subAgents.filter((a) => a.uplineCode === session.referralCode)
  const indirect = subAgents.filter((a) => a.uplineCode !== session.referralCode)
  const active = subAgents.filter((a) => a.status === 'active')
  const totalVolume = subAgents.reduce((sum, a) => sum + a.volume, 0)
  const dormantCount = active.filter((a) => a.lastSaleAt === null || daysSince(a.lastSaleAt) > DORMANT_DAYS).length

  const needle = query.trim().toLowerCase()
  const visibleAgents = needle
    ? subAgents.filter(
        (a) => a.name.toLowerCase().includes(needle) || a.phone.replace(/\D/g, '').includes(needle.replace(/\D/g, '')),
      )
    : subAgents

  const shareSell = encodeURIComponent(
    `Buy data, airtime and result checkers from me, quick delivery: ${sellLink}`,
  )
  const shareDomain = domainUrl
    ? encodeURIComponent(
        `Buy data, airtime and result checkers from me, quick delivery: ${domainUrl}`,
      )
    : ''
  const shareRefer = encodeURIComponent(
    `Start selling data bundles at your own prices with JamesDataConsult. Sign up with my link: ${referralLink}`,
  )

  return (
    <div>
      <PageHead
        title="Sell &amp; refer"
        subtitle="One link sells to customers. The other recruits agents under you."
      />

      {/* ── The sell link. This is how an agent actually makes money. ── */}
      <div data-tour="agent-sell-link">
      <Card className="overflow-hidden">
        <div className="bg-brand-700 px-5 py-5 text-white">
          <p className="flex items-center gap-2 text-sm font-semibold text-brand-100">
            <StoreIcon className="size-4" /> YOUR SELL LINK
          </p>
          <p className="mt-1.5 text-lg font-bold">Send this to customers</p>
          <p className="mt-1 text-sm text-brand-50/90">
            They buy at your prices and pay directly. Your margin lands in your earnings the moment
            the order completes, you never touch the money or hold any stock.
          </p>
        </div>
        <div className="space-y-3 p-4 sm:p-5">
          <CopyField label="Sell link" value={sellLink} />
          <a data-tour="agent-sell-whatsapp" href={`https://wa.me/?text=${shareSell}`} target="_blank" rel="noreferrer" className="block">
            <Button block size="lg" variant="whatsapp">
              <WhatsAppIcon className="size-5" /> Share my shop on WhatsApp
            </Button>
          </a>
        </div>
      </Card>
      </div>

      {/* ── Your own domain, once it's actually live, the same shop, your own
          address. Shown only once DNS has confirmed it; before that, ShopBranding
          is where its status lives, not here. ── */}
      {domainLive && domainUrl && (
        <Card className="mt-3">
          <CardHead
            title="Your own domain"
            subtitle="The same shop, at your own address, share this instead when you have it"
            action={<GlobeIcon className="size-5 text-brand-600 dark:text-brand-300" />}
          />
          <div className="space-y-3 p-4 sm:p-5">
            {liveList.map((d) => (
              <CopyField
                key={d.domain}
                label={d.mode === 'custom' ? 'Your own domain' : 'Your subdomain'}
                value={`https://${d.domain}`}
              />
            ))}
            <a href={`https://wa.me/?text=${shareDomain}`} target="_blank" rel="noreferrer" className="block">
              <Button block size="lg" variant="whatsapp">
                <WhatsAppIcon className="size-5" /> Share your domain on WhatsApp
              </Button>
            </a>
          </div>
        </Card>
      )}

      {/* ── The referral link. Recruiting, not selling. ── */}
      <div data-tour="agent-referral-link">
      <Card className="mt-3">
        <CardHead
          title="Your referral link"
          subtitle="For people who want to sell, not buy. They become agents under you."
        />
        <div className="space-y-3 p-4 sm:p-5">
          <CopyField label="Referral code" value={session.referralCode} mono />
          <CopyField label="Referral link" value={referralLink} />
          <a href={`https://wa.me/?text=${shareRefer}`} target="_blank" rel="noreferrer" className="block">
            <Button block variant="outline">
              <WhatsAppIcon className="size-5" /> Invite an agent on WhatsApp
            </Button>
          </a>
        </div>
      </Card>
      </div>

      <div data-tour="agent-chain-stats" className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        <StatTile
          label="Agents under you"
          value={String(active.length)}
          hint={`${direct.length} direct · ${indirect.length} deeper`}
          tone="brand"
          icon={<UsersIcon className="size-5" />}
        />
        <StatTile label="Their total volume" value={cedis(totalVolume)} hint="For your own visibility only, not tied to your earnings" />
        <StatTile
          label="Gone quiet"
          value={String(dormantCount)}
          hint={`No sale in ${DORMANT_DAYS}+ days`}
          tone={dormantCount > 0 ? 'warning' : 'neutral'}
        />
      </div>

      {/* What inviting somebody does, and what it does not.
          The bonus on a referral's sales was removed at the client's request, so
          this says plainly that there is nothing to wait for, a page that left the
          question open would have agents watching for money that is never coming. */}
      <div data-tour="agent-invite-note" className="mt-3">
        <Callout tone="info" title="What you get for inviting someone">
          They join under you and show up in your chain below. You are not paid anything from what
          they sell, now or ever, every agent earns from their own sales only, at the same price
          from James no matter who is above them. Inviting someone grows your chain for your own
          visibility; it has no effect on anybody&apos;s price or earnings.
        </Callout>
      </div>

      {/* FR-5.2 */}
      <div data-tour="agent-chain-list">
      <Card className="mt-3">
        <CardHead
          title="Agents in your chain"
          subtitle={`${subAgents.length} in total`}
          action={<Badge tone="brand">{active.length} active</Badge>}
        />
        {subAgents.length > 5 && (
          <div className="border-b border-slate-100 dark:border-slate-800 p-4 sm:p-5">
            <div className="relative sm:w-72">
              <SearchIcon className="absolute inset-y-0 left-3 my-auto size-4 text-slate-500 dark:text-slate-400" />
              <TextInput
                placeholder="Name or phone number"
                className="pl-9"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                aria-label="Search your chain"
              />
            </div>
          </div>
        )}
        {subAgents.length === 0 ? (
          <EmptyState
            icon={<UsersIcon className="size-6" />}
            title="No agents yet"
            detail="Share your referral link on WhatsApp and the people who join will appear here."
          />
        ) : visibleAgents.length === 0 ? (
          <EmptyState
            icon={<UsersIcon className="size-6" />}
            title="Nobody matched that search"
            detail="Try a different name or number."
          />
        ) : (
          <TableWrap caption="Agents in your referral chain">
            <thead>
              <tr>
                <Th>Agent</Th>
                <Th>Joined via</Th>
                <Th align="right">Orders</Th>
                <Th align="right">Volume</Th>
                <Th align="right">Earned from them</Th>
                <Th>Last sale</Th>
                <Th>Status</Th>
              </tr>
            </thead>
            <tbody>
              {visibleAgents.map((agent) => {
                const isDirect = agent.uplineCode === session.referralCode
                const dormant = agent.lastSaleAt === null || daysSince(agent.lastSaleAt) > DORMANT_DAYS
                return (
                  <tr key={agent.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
                    <Td>
                      <div className="flex items-center gap-2">
                        {!isDirect && <span className="text-slate-300 dark:text-slate-600">↳</span>}
                        <div className="min-w-0">
                          <p className="truncate font-medium text-slate-900 dark:text-slate-50">{agent.name}</p>
                          <p className="tabular mt-0.5 text-xs text-slate-500 dark:text-slate-400">{agent.phone}</p>
                        </div>
                      </div>
                    </Td>
                    <Td>
                      {isDirect ? (
                        <Badge tone="brand">You</Badge>
                      ) : (
                        <span className="text-sm text-slate-600 dark:text-slate-300">
                          {subAgents.find((a) => a.referralCode === agent.uplineCode)?.name ?? '-'}
                        </span>
                      )}
                    </Td>
                    <Td align="right" className="tabular">
                      {agent.orders}
                    </Td>
                    <Td align="right" className="tabular text-slate-600 dark:text-slate-300">
                      {cedis(agent.volume)}
                    </Td>
                    <Td align="right" className="tabular font-semibold text-brand-700 dark:text-brand-300">
                      {cedis(agent.earnedForUpline)}
                    </Td>
                    <Td>
                      {agent.lastSaleAt === null ? (
                        <Badge tone="warning">Never sold</Badge>
                      ) : dormant ? (
                        <Badge tone="warning">{shortDate(agent.lastSaleAt)}</Badge>
                      ) : (
                        <span className="text-sm text-slate-600 dark:text-slate-300">{shortDate(agent.lastSaleAt)}</span>
                      )}
                    </Td>
                    <Td>
                      <Badge tone={STATUS_TONE[agent.status]}>
                        {STATUS_LABEL[agent.status]}
                      </Badge>
                    </Td>
                  </tr>
                )
              })}
            </tbody>
          </TableWrap>
        )}
        {/* Only with somebody in the list. This sat outside the guard above and
            read `subAgents[-1].joinedAt` when the list was empty, which throws
            during render, React then unmounted the whole tree, so a new agent
            with no downline saw a completely blank page with every link gone and
            nothing in the console to explain it. */}
        {subAgents.length > 0 && (
          <p className="border-t border-slate-100 dark:border-slate-800 px-4 py-3 text-xs text-slate-500 dark:text-slate-400">
            Joined dates run from {longDate(subAgents[subAgents.length - 1].joinedAt)} to{' '}
            {longDate(subAgents[0].joinedAt)}.
          </p>
        )}
      </Card>
      </div>
    </div>
  )
}
