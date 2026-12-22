import { useCallback, useEffect, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { ApiError, supportApi, type SupportStaffMember, type TicketDetail } from '../../lib/api'
import { useStore } from '../../state/store'
import { canWorkInbox, isAdmin } from '../../lib/roles'
import { cedis, dateTime } from '../../lib/format'
import { prettyPhone } from '../../lib/networks'
import { Badge, Button, Callout, Card, CardHead, PageHead, Select, Spinner, StatusBadge, Textarea } from '../../components/ui'
import { AlertIcon } from '../../components/icons'
import { TICKET_LABEL, TICKET_TONE } from './ticketStatus'

const VERIFIED: Record<NonNullable<TicketDetail['verifiedBy']>, string> = {
  phone: 'The reporter gave the buyer’s number or the number it was sent to.',
  seller: 'The reporter is the agent who sold it.',
  account: 'The reporter is signed in as the buyer.',
}

const buttonClass =
  'inline-flex min-h-11 items-center justify-center rounded-xl px-4 text-sm font-semibold text-white'

/** One report: what they said, how to reach them, the order, and the team's notes. */
export default function Ticket() {
  const { id = '' } = useParams()
  const { session } = useStore()
  const [t, setT] = useState<TicketDetail | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [note, setNote] = useState('')
  const [staff, setStaff] = useState<SupportStaffMember[]>([])

  const load = useCallback(async () => {
    try {
      setT(await supportApi.ticket(id))
      setError('')
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load this report.')
    }
  }, [id])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    if (isAdmin(session?.role)) supportApi.staff().then(setStaff, () => undefined)
  }, [session?.role])

  // Every change goes through here: one place for the busy state and the error.
  const run = async (action: () => Promise<TicketDetail>) => {
    setBusy(true)
    setError('')
    try {
      setT(await action())
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'That did not work. Try again.')
    } finally {
      setBusy(false)
    }
  }

  if (!canWorkInbox(session?.role)) return null
  if (!t) {
    return error ? (
      <Callout tone="danger" icon={<AlertIcon className="size-4" />}>
        {error} <Link to="/desk" className="font-semibold underline">Back to the inbox</Link>
      </Callout>
    ) : (
      <div className="py-10 text-center">
        <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
      </div>
    )
  }

  const greeting = encodeURIComponent(
    `Hello ${t.name.split(' ')[0]}, this is JKBK DATA HUB support about your ${t.kindLabel.toLowerCase()}${t.reference ? ` (${t.reference})` : ''}.`,
  )
  const whatsapp = `https://wa.me/233${t.phone.slice(1)}?text=${greeting}`
  const unassigned = !t.assignedTo

  return (
    <div>
      <Link to="/desk" className="text-sm font-semibold text-brand-700 dark:text-brand-300">
        &larr; Support inbox
      </Link>
      <PageHead
        title={`T-${t.number} · ${t.kindLabel}`}
        subtitle={`${t.name} · reported ${dateTime(t.createdAt)}`}
        action={<Badge tone={TICKET_TONE[t.status]}>{TICKET_LABEL[t.status]}</Badge>}
      />

      {error && (
        <Callout tone="danger" className="mb-3" icon={<AlertIcon className="size-4" />}>
          {error}
        </Callout>
      )}

      <Card className="p-4 sm:p-5">
        <p className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">What they said</p>
        <p className="mt-2 text-base whitespace-pre-wrap text-slate-900 dark:text-slate-50">{t.message}</p>

        <div className="mt-4 flex flex-wrap gap-2">
          <a href={`tel:${t.phone}`} className={`${buttonClass} bg-brand-700`}>
            Call {prettyPhone(t.phone)}
          </a>
          <a href={whatsapp} target="_blank" rel="noreferrer" className={`${buttonClass} bg-green-600`}>
            WhatsApp them
          </a>
          {t.email && (
            <a href={`mailto:${t.email}`} className={`${buttonClass} border border-brand-700 bg-white text-brand-700!`}>
              Email them
            </a>
          )}
        </div>
        {!t.email && <p className="mt-2 text-xs text-amber-700 dark:text-amber-400">They gave no email, so call or text them.</p>}
        <p className="mt-3 text-xs text-slate-500 dark:text-slate-400">
          {t.signedIn ? 'Signed in when they reported.' : 'A guest, not signed in.'}
          {t.shop ? ` Shop: ${t.shop}.` : ''}
        </p>
      </Card>

      {t.order ? (
        <Card className="mt-3 p-4 sm:p-5">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-xs font-bold tracking-wide text-slate-500 uppercase dark:text-slate-400">Order {t.order.reference}</p>
            <StatusBadge status={t.order.status as never} />
            {t.order.refunded && <Badge tone="info">Refunded</Badge>}
          </div>
          {t.verifiedBy && <p className="mt-1 text-xs text-green-700 dark:text-green-400">✓ Checked. {VERIFIED[t.verifiedBy]}</p>}
          <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
            <dt className="text-slate-500 dark:text-slate-400">Bundle</dt>
            <dd className="font-semibold">{t.order.productName}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Sent to</dt>
            <dd className="font-semibold">{prettyPhone(t.order.recipient)}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Paid</dt>
            <dd className="font-semibold">{cedis(t.order.salePrice)}</dd>
            <dt className="text-slate-500 dark:text-slate-400">Placed</dt>
            <dd className="font-semibold">{dateTime(t.order.createdAt)}</dd>
            {t.order.completedAt && (
              <>
                <dt className="text-slate-500 dark:text-slate-400">Delivered</dt>
                <dd className="font-semibold">{dateTime(t.order.completedAt)}</dd>
              </>
            )}
            <dt className="text-slate-500 dark:text-slate-400">Sold through</dt>
            <dd className="font-semibold">{t.order.soldBy ?? 'Direct, no agent'}</dd>
          </dl>
        </Card>
      ) : t.reference ? (
        <Callout tone="warning" className="mt-3" icon={<AlertIcon className="size-4" />}>
          They named {t.reference}, but that order could not be loaded.
        </Callout>
      ) : null}

      <Card className="mt-3 p-4 sm:p-5">
        <p className="text-sm font-semibold text-slate-900 dark:text-slate-50">
          {unassigned ? 'Nobody has taken this report yet.' : t.mine ? 'This report is with you.' : `This report is with ${t.assignedTo}.`}
        </p>
        <div className="mt-3 flex flex-wrap gap-2">
          {unassigned && t.status !== 'resolved' && (
            <Button loading={busy} onClick={() => void run(() => supportApi.claim(t.id))}>
              Take this report
            </Button>
          )}
          {t.canAct && t.status !== 'resolved' && !unassigned && (
            <Button loading={busy} onClick={() => void run(() => supportApi.setStatus(t.id, 'resolved'))}>
              Mark resolved
            </Button>
          )}
          {t.canAct && t.status === 'resolved' && (
            <Button variant="outline" loading={busy} onClick={() => void run(() => supportApi.setStatus(t.id, 'working'))}>
              Reopen
            </Button>
          )}
        </div>
        {t.status === 'resolved' && t.resolvedAt && (
          <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
            Resolved{t.resolvedBy ? ` by ${t.resolvedBy}` : ''} {dateTime(t.resolvedAt)}.
          </p>
        )}

        {isAdmin(session?.role) && (
          <div className="mt-4 max-w-xs">
            <label htmlFor="assign" className="text-xs font-semibold text-slate-500 dark:text-slate-400">
              Hand to
            </label>
            <Select
              id="assign"
              value=""
              disabled={busy}
              onChange={(event) => {
                const value = event.target.value
                if (value) void run(() => supportApi.assign(t.id, value === '__none' ? null : value))
              }}
            >
              <option value="">Choose a person…</option>
              {staff
                .filter((s) => s.status === 'active')
                .map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              <option value="__none">Put back in the unassigned list</option>
            </Select>
          </div>
        )}
      </Card>

      <Card className="mt-3">
        <CardHead title="Notes" />
        <div className="space-y-3 p-4 sm:p-5">
          {t.notes.map((n) => (
            <div key={n.id}>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {n.system ? 'Update' : n.author} · {dateTime(n.createdAt)}
              </p>
              <p className={n.system ? 'text-sm text-slate-500 italic dark:text-slate-400' : 'text-sm whitespace-pre-wrap text-slate-900 dark:text-slate-50'}>
                {n.body}
              </p>
            </div>
          ))}
          <div>
            <Textarea
              rows={3}
              maxLength={2000}
              placeholder="What you did or found: “Called, no answer. Will retry at 3pm.”"
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <Button
              className="mt-2"
              variant="outline"
              loading={busy}
              disabled={!note.trim()}
              onClick={() =>
                void run(async () => {
                  const next = await supportApi.addNote(t.id, note)
                  setNote('')
                  return next
                })
              }
            >
              Add note
            </Button>
          </div>
        </div>
      </Card>
    </div>
  )
}

