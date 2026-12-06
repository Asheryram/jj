import { useEffect, useState } from 'react'
import { api, ApiError } from '../../lib/api'
import { Card, Toggle } from '../../components/ui'

/**
 * "I'm taking support reports." New customer problem reports take turns
 * between everyone with this on, so nobody keeps a list of names anywhere.
 */
export function SupportDutyCard() {
  const [duty, setDuty] = useState<{ onDuty: boolean; team: { name: string }[] } | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    api.supportDuty().then(setDuty, () => setDuty(null))
  }, [])

  if (!duty) return null

  const change = async (next: boolean) => {
    setBusy(true)
    setError('')
    try {
      setDuty(await api.setSupportDuty(next))
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'Could not change that. Try again.')
    } finally {
      setBusy(false)
    }
  }

  const others = duty.team.length - (duty.onDuty ? 1 : 0)
  return (
    <Card className="mb-3 flex items-center gap-4 p-4">
      <div className="min-w-0 flex-1">
        <label htmlFor="support-duty" className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          I'm answering support reports
        </label>
        <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
          {duty.team.length === 0
            ? 'Nobody is on duty, so reports go to the fallback list.'
            : duty.onDuty
              ? others > 0
                ? `Reports take turns between you and ${others} other${others === 1 ? '' : 's'}.`
                : 'Every report comes to you.'
              : `On duty now: ${duty.team.map((p) => p.name).join(', ')}.`}
        </p>
        {error && <p className="mt-1 text-xs text-red-600">{error}</p>}
      </div>
      <Toggle id="support-duty" label="Answering support reports" checked={duty.onDuty} disabled={busy} onChange={(v) => void change(v)} />
    </Card>
  )
}
