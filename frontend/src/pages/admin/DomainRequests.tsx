import { useCallback, useEffect, useState } from 'react'
import {
  api,
  ApiError,
  type AdminDomainRow,
  type BillingInterval,
  type DomainMode,
  type DomainPrice,
} from '../../lib/api'
import { useStore } from '../../state/store'
import { cedis, dateTime } from '../../lib/format'
import {
  Badge,
  Button,
  Callout,
  Card,
  CardHead,
  EmptyState,
  Field,
  Modal,
  PageHead,
  QuickReasons,
  Segmented,
  Spinner,
  TextInput,
} from '../../components/ui'
import { AlertIcon, GlobeIcon } from '../../components/icons'

const MODE_LABEL: Record<DomainMode, string> = { subdomain: 'Subdomain', custom: 'Own domain' }
const INTERVAL_LABEL: Record<BillingInterval, string> = { monthly: 'monthly', yearly: 'yearly' }

type Filter = 'pending' | 'all'

/**
 * Superadmin-only (see `AdminDomainsController`), approving a domain is
 * vouching that whoever asked for it actually controls it, the same trust
 * decision as creating an admin account. It sits outside James's own admin
 * nav for that reason.
 *
 * `allowed` and `active` are independent on purpose (see the `CustomDomain`
 * model): a domain can be approved but waiting on DNS, or approved and later
 * suspended without losing that approval record. So a row is one of four
 * real states, not three, waiting, approved-not-live, live, or refused,
 * and each gets its own action.
 */
export default function DomainRequests() {
  const { session } = useStore()
  // Approving a domain is the superadmin's call; an admin only sets the price.
  const isSuperadmin = session?.role === 'superadmin'
  return (
    <div>
      <PageHead
        title={isSuperadmin ? 'Custom domains' : 'Domain pricing'}
        subtitle={
          isSuperadmin
            ? 'Domains agents have asked to point at their own shop.'
            : 'What an agent pays for a subdomain or a domain of their own.'
        }
      />
      <DomainPricingCard />
      {isSuperadmin && (
        <>
          <ActionLegend />
          <DomainQueue />
        </>
      )}
    </div>
  )
}

/**
 * What a domain costs, split by who sets which half, see the backend's own
 * `DomainPricing` model doc comment. Each role only ever sees, and can only
 * ever save, its own column, `PATCH /admin/domain-pricing/cost` and
 * `/price` are separately role-gated server-side regardless of what this
 * renders, this is just not showing a control that would 403 anyway.
 */
function DomainPricingCard() {
  const { session, pushToast } = useStore()
  const [rows, setRows] = useState<DomainPrice[] | null>(null)
  const [drafts, setDrafts] = useState<Record<string, string>>({})
  const [savingKey, setSavingKey] = useState<string | null>(null)

  const isSuperadmin = session?.role === 'superadmin'
  const isAdmin = session?.role === 'admin'

  const load = useCallback(async () => {
    try {
      const priceRows = await api.adminDomainPricing()
      setRows(priceRows)
      const next: Record<string, string> = {}
      for (const row of priceRows) {
        next[`${row.mode}:${row.interval}:cost`] = ((row.costAmount ?? 0) / 100).toFixed(2)
        next[`${row.mode}:${row.interval}:price`] = ((row.adminAmount ?? 0) / 100).toFixed(2)
      }
      setDrafts(next)
    } catch {
      setRows(null)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  if (!isSuperadmin && !isAdmin) return null

  const save = async (mode: DomainMode, interval: BillingInterval, field: 'cost' | 'price') => {
    const key = `${mode}:${interval}:${field}`
    const cedisValue = Number(drafts[key])
    if (!Number.isFinite(cedisValue) || cedisValue < 0) {
      pushToast({ tone: 'error', title: 'Enter an amount like 20 or 20.00.' })
      return
    }
    const amount = Math.round(cedisValue * 100)
    setSavingKey(key)
    try {
      const updated = field === 'cost' ? await api.setDomainCost(mode, interval, amount) : await api.setDomainPrice(mode, interval, amount)
      setRows(updated)
      pushToast({ tone: 'success', title: `${MODE_LABEL[mode]} ${INTERVAL_LABEL[interval]}: ${field === 'cost' ? "platform's part" : "admin's part"} set to ${cedis(amount)}` })
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: caught instanceof ApiError ? caught.message : 'We could not save that.',
      })
    } finally {
      setSavingKey(null)
    }
  }

  return (
    <Card className="mt-3">
      <CardHead
        title="Domain pricing"
        subtitle="What an agent pays is the platform's part plus the admin's part, added together. Each is set by its own role."
      />
      <div className="p-4 sm:p-5">
        {rows === null ? (
          <div className="py-6 text-center">
            <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
          </div>
        ) : (
          <div className="space-y-3">
            {rows.some((r) => !r.priceSet) && (
              <Callout tone="warning" title="Some prices were never set">
                Until a price is saved for a kind and billing period, agents cannot request it. A missing price
                does not mean free: save 0 if you really mean free.
              </Callout>
            )}
            {(['subdomain', 'custom'] as const).map((mode) => (
              <div key={mode} className="rounded-xl border border-slate-200 dark:border-slate-700 p-3.5">
                <p className="mb-2 text-sm font-semibold text-slate-800 dark:text-slate-100">{MODE_LABEL[mode]}</p>
                <div className="grid gap-4 sm:grid-cols-2">
                  {(['monthly', 'yearly'] as const).map((interval) => {
                    const row = rows.find((r) => r.mode === mode && r.interval === interval)
                    return (
                      <div key={interval} className="space-y-2.5">
                        <p className="text-xs font-semibold uppercase tracking-wide text-slate-500 dark:text-slate-400">
                          {INTERVAL_LABEL[interval]}
                        </p>
                        {(['cost', 'price'] as const).map((field) => {
                          // Each role edits only its own part: the superadmin the platform's, an admin theirs.
                          const mine: 'cost' | 'price' = isSuperadmin ? 'cost' : 'price'
                          const key = `${mode}:${interval}:${field}`
                          const unset = row && !row.priceSet
                          if (field !== mine) {
                            const other = field === 'cost' ? row?.costAmount ?? 0 : row?.adminAmount ?? 0
                            return (
                              <p key={key} className="text-sm text-slate-500 dark:text-slate-400">
                                {field === 'cost' ? "Platform's part" : "Admin's part"}: {cedis(other)}
                              </p>
                            )
                          }
                          const label = field === 'cost' ? `${INTERVAL_LABEL[interval]}: platform's part (GHS)` : `${INTERVAL_LABEL[interval]}: admin's part (GHS)`
                          return (
                            <Field key={key} label={label} htmlFor={`price-${key}`}>
                              <div className="flex gap-2">
                                <TextInput
                                  id={`price-${key}`}
                                  inputMode="decimal"
                                  value={drafts[key] ?? '0.00'}
                                  disabled={savingKey === key}
                                  onChange={(event) =>
                                    setDrafts((prev) => ({ ...prev, [key]: event.target.value.replace(/[^0-9.]/g, '') }))
                                  }
                                  onKeyDown={(event) => {
                                    if (event.key === 'Enter') void save(mode, interval, field)
                                  }}
                                />
                                <Button
                                  size="sm"
                                  variant={unset ? 'primary' : 'outline'}
                                  className="shrink-0"
                                  loading={savingKey === key}
                                  onClick={() => void save(mode, interval, field)}
                                >
                                  Save
                                </Button>
                              </div>
                            </Field>
                          )
                        })}
                        <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">
                          Agent pays {cedis(row?.priceAmount ?? 0)}
                          {row && !row.priceSet && <span className="ml-1 font-normal text-amber-600">(not set yet)</span>}
                        </p>
                      </div>
                    )
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  )
}

const LEGEND: { term: string; meaning: string }[] = [
  {
    term: 'Approve',
    meaning:
      "Grants a waiting request permission to use that domain at all. Does not make it live yet, DNS still has to be pointed here first.",
  },
  {
    term: 'Refuse',
    meaning: 'Turns down a waiting request. Needs a reason, which the agent is shown.',
  },
  {
    term: 'Mark as live',
    meaning:
      "Tries to put an approved domain live right now. It only works if the agent has proven the domain is theirs (the DNS record) and the domain is really reaching us; then, for a free domain, it switches on. A priced one goes live when the agent pays for it, nothing is charged for them. Otherwise it tells you what is missing. You rarely need it: an approved domain is checked automatically every few hours. Also lifts a suspension.",
  },
  {
    term: 'Suspend',
    meaning:
      "Takes a domain offline on purpose, without withdrawing its approval. It stays off, the automatic check will not switch it back on. \"Mark as live\" lifts it.",
  },
  {
    term: 'Revoke',
    meaning:
      "Fully withdraws approval, not a pause. Needs a reason, takes the domain offline immediately if it was live, and it will not work again until someone re-approves it.",
  },
  {
    term: 'Approve after all',
    meaning: 'Reconsiders a refused or revoked domain, putting it back in the approved state.',
  },
]

/** A reference for what each action actually changes, collapsed by default once you know it. */
function ActionLegend() {
  return (
    <details className="mt-3 rounded-xl border border-slate-200 dark:border-slate-700 open:bg-slate-50 dark:open:bg-slate-800/60">
      <summary className="cursor-pointer px-3.5 py-3 text-sm font-semibold text-slate-700 dark:text-slate-200">
        What do these buttons do?
      </summary>
      <dl className="space-y-3 border-t border-slate-100 dark:border-slate-800 px-3.5 py-3.5">
        {LEGEND.map(({ term, meaning }) => (
          <div key={term}>
            <dt className="font-mono text-sm font-semibold text-slate-900 dark:text-slate-50">{term}</dt>
            <dd className="mt-0.5 text-sm text-slate-600 dark:text-slate-300">{meaning}</dd>
          </div>
        ))}
      </dl>
    </details>
  )
}

function DomainQueue() {
  const { pushToast } = useStore()
  const [rows, setRows] = useState<AdminDomainRow[] | null>(null)
  const [filter, setFilter] = useState<Filter>('pending')
  const [busyId, setBusyId] = useState<string | null>(null)
  const [rejecting, setRejecting] = useState<AdminDomainRow | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await api.adminDomains(filter === 'pending'))
    } catch {
      setRows([])
    }
  }, [filter])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (
    row: AdminDomainRow,
    body: { allowed?: boolean; active?: boolean },
    successTitle: string,
  ) => {
    setBusyId(row.id)
    try {
      await api.reviewDomain(row.id, body)
      await load()
      pushToast({ tone: 'success', title: successTitle })
    } catch (caught) {
      pushToast({
        tone: 'error',
        title: caught instanceof ApiError ? caught.message : 'We could not save that.',
      })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <>
      <Card className="mt-3">
        <CardHead
          title="Requests"
          subtitle="Look up who owns a domain before approving it, a shop takes card and Mobile Money details."
          action={
            <Segmented<Filter>
              options={[
                { value: 'pending', label: 'Waiting' },
                { value: 'all', label: 'All' },
              ]}
              value={filter}
              onChange={setFilter}
            />
          }
        />
        <div className="space-y-3 p-4 sm:p-5">
          {rows === null ? (
            <div className="py-8 text-center">
              <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
            </div>
          ) : rows.length === 0 ? (
            <EmptyState
              icon={<GlobeIcon className="size-6" />}
              title={filter === 'pending' ? 'Nothing waiting' : 'No domains yet'}
              detail={
                filter === 'pending'
                  ? 'No agent has asked for a custom domain.'
                  : 'No agent has ever requested one.'
              }
            />
          ) : (
            rows.map((row) => (
              <DomainRow
                key={row.id}
                row={row}
                busy={busyId === row.id}
                onApprove={() => void act(row, { allowed: true }, `${row.domain} approved`)}
                onReject={() => setRejecting(row)}
                onGoLive={() => void act(row, { active: true }, `${row.domain} is now live`)}
                onSuspend={() => void act(row, { active: false }, `${row.domain} suspended`)}
                onReconsider={() => void act(row, { allowed: true }, `${row.domain} approved`)}
              />
            ))
          )}
        </div>
      </Card>

      <RejectModal
        request={rejecting}
        onClose={() => setRejecting(null)}
        onRejected={() => load()}
      />
    </>
  )
}

function DomainRow({
  row,
  busy,
  onApprove,
  onReject,
  onGoLive,
  onSuspend,
  onReconsider,
}: {
  row: AdminDomainRow
  busy: boolean
  onApprove: () => void
  onReject: () => void
  onGoLive: () => void
  onSuspend: () => void
  onReconsider: () => void
}) {
  const waiting = row.reviewedAt === null
  const refused = !waiting && !row.allowed
  const live = row.allowed && row.active
  const approvedNotLive = row.allowed && !row.active && !row.suspended
  const suspended = row.allowed && !row.active && row.suspended

  return (
    <div className="rounded-xl border border-slate-200 dark:border-slate-700 p-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-1.5">
            <p className="font-mono font-semibold text-slate-900 dark:text-slate-50">{row.domain}</p>
            <Badge tone="neutral">{MODE_LABEL[row.mode]}</Badge>
          </div>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {row.agentName} · {row.agentCode} · requested {dateTime(row.requestedAt)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {cedis(row.priceAmount)} {INTERVAL_LABEL[row.billingInterval]}
            {row.nextRenewalAt && !row.graceEndsAt && <> · renews {dateTime(row.nextRenewalAt)}</>}
            {row.graceEndsAt && (
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                {' '}
                · payment overdue, grace until {dateTime(row.graceEndsAt)}
              </span>
            )}
          </p>
          <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
            {row.mode === 'subdomain' ? (
              'Our own subdomain, nothing to prove.'
            ) : row.verified ? (
              <span className="text-emerald-700 dark:text-emerald-400">Ownership proven by DNS.</span>
            ) : (
              <span className="font-semibold text-amber-700 dark:text-amber-400">
                Ownership not proven yet. It cannot go live until the agent's DNS record is found.
              </span>
            )}
            {row.checkNote && !row.active && <> · {row.checkNote}</>}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {waiting && <Badge tone="warning">waiting</Badge>}
          {live && <Badge tone="success">live</Badge>}
          {approvedNotLive && <Badge tone="info">approved, not live</Badge>}
          {suspended && <Badge tone="warning">suspended</Badge>}
          {refused && <Badge tone="danger">refused</Badge>}

          {waiting && (
            <>
              <Button size="sm" loading={busy} onClick={onApprove}>
                Approve
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={onReject}>
                Refuse
              </Button>
            </>
          )}
          {(approvedNotLive || suspended) && (
            <>
              <Button size="sm" loading={busy} onClick={onGoLive}>
                Mark as live
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={onReject}>
                Revoke
              </Button>
            </>
          )}
          {live && (
            <>
              <Button size="sm" variant="outline" loading={busy} onClick={onSuspend}>
                Suspend
              </Button>
              <Button size="sm" variant="outline" disabled={busy} onClick={onReject}>
                Revoke
              </Button>
            </>
          )}
          {refused && (
            <Button size="sm" loading={busy} onClick={onReconsider}>
              Approve after all
            </Button>
          )}
        </div>
      </div>

      {refused && row.reason && (
        <p className="mt-2 text-xs text-red-700 dark:text-red-400">Refused: {row.reason}</p>
      )}
    </div>
  )
}

/** Refusing or revoking needs a reason, the agent is shown it either way. */
function RejectModal({
  request,
  onClose,
  onRejected,
}: {
  request: AdminDomainRow | null
  onClose: () => void
  onRejected: () => Promise<void>
}) {
  const { pushToast } = useStore()
  const [reason, setReason] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const key = request?.id ?? 'none'
  const [lastKey, setLastKey] = useState(key)
  if (key !== lastKey) {
    setLastKey(key)
    setReason('')
    setError('')
  }

  if (!request) return null
  const wasLive = request.allowed

  const submit = async () => {
    if (reason.trim().length < 5) {
      setError('Say why, so the agent can fix it and try again.')
      return
    }
    setBusy(true)
    try {
      await api.reviewDomain(request.id, { allowed: false, reason: reason.trim() })
      await onRejected()
      pushToast({ tone: 'info', title: `${wasLive ? 'Revoked' : 'Refused'} ${request.domain}` })
      onClose()
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'We could not save that.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title={`${wasLive ? 'Revoke' : 'Refuse'}, ${request.domain}`}>
      <form
        className="space-y-4"
        onSubmit={(event) => {
          event.preventDefault()
          void submit()
        }}
      >
        <Callout tone="info" icon={<AlertIcon className="size-4" />}>
          {wasLive
            ? 'This takes the domain offline immediately and clears its approval.'
            : 'The agent sees this message, so write it as something they can act on.'}
        </Callout>

        <QuickReasons
          options={['This domain impersonates a known bank', 'Could not verify ownership of this domain']}
          onPick={(text) => {
            setReason(text)
            setError('')
          }}
        />

        <Field label="Why?" htmlFor="reject-domain-reason" error={error}>
          <TextInput
            id="reject-domain-reason"
            placeholder="This domain impersonates a known bank"
            value={reason}
            invalid={Boolean(error)}
            onChange={(event) => {
              setReason(event.target.value)
              setError('')
            }}
          />
        </Field>

        <div className="flex gap-2">
          <Button type="submit" block variant="outline" loading={busy}>
            {wasLive ? 'Revoke' : 'Refuse'}
          </Button>
          <Button type="button" block disabled={busy} onClick={onClose}>
            Cancel
          </Button>
        </div>
      </form>
    </Modal>
  )
}
