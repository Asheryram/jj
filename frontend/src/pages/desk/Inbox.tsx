import { useCallback, useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { ApiError, supportApi, type InboxView, type TicketRow } from '../../lib/api'
import { dateTime } from '../../lib/format'
import { Badge, Callout, Card, EmptyState, PageHead, Segmented, Spinner } from '../../components/ui'
import { AlertIcon } from '../../components/icons'
import { SupportDutyCard } from '../admin/SupportDutyCard'
import { TICKET_LABEL, TICKET_TONE } from './ticketStatus'

/**
 * The support inbox: customer reports, newest first, each with one owner.
 *
 * A support person sees what is assigned to them and what nobody has taken
 * yet; an admin sees everything. The server decides that, this only asks.
 */
export default function Inbox() {
  const [view, setView] = useState<InboxView>('open')
  const [data, setData] = useState<{ counts: { open: number; mine: number; unassigned: number }; tickets: TicketRow[] } | null>(null)
  const [error, setError] = useState('')

  const load = useCallback(async (next: InboxView) => {
    try {
      setData(await supportApi.inbox(next))
      setError('')
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not load the inbox.')
    }
  }, [])

  useEffect(() => {
    void load(view)
    // A quiet refresh, so a report that arrives while somebody is on this page shows up.
    const timer = window.setInterval(() => void load(view), 30_000)
    return () => window.clearInterval(timer)
  }, [view, load])

  const counts = data?.counts

  return (
    <div>
      <PageHead title="Support inbox" subtitle="Customer reports. Take one, sort it out, then mark it resolved." />
      <SupportDutyCard />

      <Segmented<InboxView>
        value={view}
        onChange={setView}
        options={[
          { value: 'open', label: `Open${counts ? ` (${counts.open})` : ''}` },
          { value: 'mine', label: `Mine${counts ? ` (${counts.mine})` : ''}` },
          { value: 'unassigned', label: `Not taken${counts ? ` (${counts.unassigned})` : ''}` },
          { value: 'resolved', label: 'Resolved' },
        ]}
      />

      {error && (
        <Callout tone="danger" className="mt-3" icon={<AlertIcon className="size-4" />}>
          {error}
        </Callout>
      )}

      {!data && !error ? (
        <div className="py-10 text-center">
          <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
        </div>
      ) : data && data.tickets.length === 0 ? (
        <Card className="mt-3 p-4">
          <EmptyState title={view === 'resolved' ? 'Nothing resolved yet' : 'Nothing waiting'} detail="New reports show up here as they come in." />
        </Card>
      ) : (
        <div className="mt-3 space-y-2">
          {data?.tickets.map((t) => (
            <Link key={t.id} to={`/desk/${t.id}`} className="block">
              <Card className="p-4 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-slate-500 dark:text-slate-400">T-{t.number}</span>
                  <Badge tone="neutral">{t.kindLabel}</Badge>
                  <Badge tone={TICKET_TONE[t.status]}>{TICKET_LABEL[t.status]}</Badge>
                  {t.reference && <span className="font-mono text-xs text-slate-500 dark:text-slate-400">{t.reference}</span>}
                  <span className="ml-auto text-xs text-slate-500 dark:text-slate-400">{dateTime(t.createdAt)}</span>
                </div>
                <p className="mt-2 text-sm font-semibold text-slate-900 dark:text-slate-50">{t.name}</p>
                <p className="mt-0.5 line-clamp-2 text-sm text-slate-600 dark:text-slate-300">{t.preview}</p>
                <p className="mt-2 text-xs text-slate-500 dark:text-slate-400">
                  {t.assignedTo ? (t.mine ? 'With you' : `With ${t.assignedTo}`) : 'Nobody has taken this yet'}
                </p>
              </Card>
            </Link>
          ))}
        </div>
      )}
    </div>
  )
}
