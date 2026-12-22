import { useCallback, useEffect, useState } from 'react'
import { ApiError, supportApi, type SupportStaffMember } from '../../lib/api'
import { useStore } from '../../state/store'
import { Badge, Button, Callout, Card, CardHead, CopyField, Field, Modal, PageHead, Spinner, TableWrap, Td, TextInput, Th } from '../../components/ui'
import { AlertIcon, CheckIcon, UsersIcon } from '../../components/icons'

type Issued = { email: string; link: string; emailed: boolean; emailProblem: string | null }

/**
 * The people who answer customer reports.
 *
 * A support account sees the support inbox and nothing else: no money, no
 * agents, no prices. Adding one mints a one-time link and they choose their own
 * password, which nobody here ever sees.
 */
export default function SupportTeam() {
  const { pushToast } = useStore()
  const [rows, setRows] = useState<SupportStaffMember[] | null>(null)
  const [error, setError] = useState('')
  const [adding, setAdding] = useState(false)
  const [issued, setIssued] = useState<Issued | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setRows(await supportApi.staff())
      setError('')
    } catch (caught) {
      setError(caught instanceof ApiError ? caught.message : 'We could not load the support team.')
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const act = async (member: SupportStaffMember, what: 'link' | 'suspend' | 'restore') => {
    setBusyId(member.id)
    try {
      if (what === 'link') {
        const result = await supportApi.staffLink(member.id)
        setIssued({ email: result.email, link: result.setupLink, emailed: result.emailed, emailProblem: result.emailProblem })
      } else {
        await (what === 'suspend' ? supportApi.suspendStaff(member.id) : supportApi.restoreStaff(member.id))
        pushToast({ tone: what === 'suspend' ? 'info' : 'success', title: `${member.name} ${what === 'suspend' ? 'suspended' : 'restored'}` })
      }
      await load()
    } catch (caught) {
      pushToast({ tone: 'error', title: caught instanceof ApiError ? caught.message : 'That did not work.' })
    } finally {
      setBusyId(null)
    }
  }

  return (
    <div>
      <PageHead title="Support team" subtitle="People who answer customer reports. They see the support inbox and nothing else." />

      {error && (
        <Callout tone="danger" className="mt-3" icon={<AlertIcon className="size-4" />}>
          {error}
        </Callout>
      )}

      <Card className="mt-3">
        <CardHead
          title="Support accounts"
          action={
            <Button size="sm" onClick={() => setAdding(true)}>
              Add a support person
            </Button>
          }
        />
        <div className="p-4 sm:p-5">
          {rows === null ? (
            <div className="py-8 text-center">
              <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
            </div>
          ) : rows.length === 0 ? (
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Nobody yet. Until you add someone, reports go to whichever admin has switched on duty.
            </p>
          ) : (
            <TableWrap caption="Support accounts">
              <thead>
                <tr>
                  <Th>Who</Th>
                  <Th>State</Th>
                  <Th align="right" />
                </tr>
              </thead>
              <tbody>
                {rows.map((member) => (
                  <tr key={member.id} className="hover:bg-slate-50 dark:hover:bg-slate-800">
                    <Td>
                      <p className="font-medium text-slate-900 dark:text-slate-50">{member.name}</p>
                      <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{member.email}</p>
                    </Td>
                    <Td>
                      {member.status !== 'active' ? (
                        <Badge tone="danger">suspended</Badge>
                      ) : member.pendingSetup ? (
                        <Badge tone="warning">awaiting password</Badge>
                      ) : member.onDuty ? (
                        <Badge tone="success">on duty</Badge>
                      ) : (
                        <Badge tone="neutral">off duty</Badge>
                      )}
                    </Td>
                    <Td align="right">
                      <div className="flex flex-wrap justify-end gap-2">
                        {member.status === 'active' && (
                          <Button size="sm" variant="outline" disabled={busyId === member.id} onClick={() => void act(member, 'link')}>
                            New link
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busyId === member.id}
                          onClick={() => void act(member, member.status === 'active' ? 'suspend' : 'restore')}
                        >
                          {member.status === 'active' ? 'Suspend' : 'Restore'}
                        </Button>
                      </div>
                    </Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </div>
      </Card>

      <Callout tone="info" className="mt-3" icon={<UsersIcon className="size-4" />}>
        New reports go to whoever is on duty, taking turns. Each person switches themselves on or off at the top of the
        support inbox. If nobody is on duty, reports wait in the inbox as not taken.
      </Callout>

      <AddModal
        open={adding}
        onClose={() => setAdding(false)}
        onCreated={async (result) => {
          if (result.addedToExistingAccount || !result.setupLink) {
            pushToast({
              tone: 'success',
              title: 'Support profile added to that account',
              detail: `${result.email} already had an account, so no new password is needed. They switch profiles from the picker at the top.`,
            })
          } else {
            setIssued({ email: result.email, link: result.setupLink, emailed: result.emailed, emailProblem: result.emailProblem })
          }
          await load()
        }}
      />

      {issued && (
        <Modal open onClose={() => setIssued(null)} title={issued.emailed ? 'Link emailed' : 'Pass this link on'}>
          <div className="space-y-4">
            {issued.emailed ? (
              <Callout tone="success" icon={<CheckIcon className="size-4" />}>
                <strong className="font-semibold">Emailed to {issued.email}.</strong> The link below is the same one, in case it lands in spam.
              </Callout>
            ) : (
              <Callout tone="warning" icon={<AlertIcon className="size-4" />}>
                <strong className="font-semibold">Nothing has been emailed.</strong> {issued.emailProblem ?? 'Email is not working on this server.'} Send
                this to {issued.email} yourself.
              </Callout>
            )}
            <CopyField label="One-time link" value={issued.link} />
            <p className="text-sm text-slate-600 dark:text-slate-300">
              It works once and expires in 48 hours. A new link cancels this one.
            </p>
            <Button className="w-full" onClick={() => setIssued(null)}>
              Done
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

function AddModal({
  open,
  onClose,
  onCreated,
}: {
  open: boolean
  onClose: () => void
  onCreated: (result: { email: string; setupLink: string | null; emailed: boolean; emailProblem: string | null; addedToExistingAccount: boolean }) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [phone, setPhone] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [existingOwner, setExistingOwner] = useState('')

  if (!open) return null

  const submit = async (confirmExisting = false) => {
    setBusy(true)
    try {
      const result = await supportApi.addStaff({ name: name.trim(), email: email.trim(), phone, confirmExisting })
      setName('')
      setEmail('')
      setPhone('')
      setExistingOwner('')
      onClose()
      await onCreated(result)
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'EXISTING_ACCOUNT') setExistingOwner(caught.message)
      else setError(caught instanceof ApiError ? caught.message : 'We could not create that account.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Modal open onClose={onClose} title="Add a support person">
      <div className="space-y-4">
        <p className="text-sm text-slate-600 dark:text-slate-300">
          They answer customer reports and can see the orders those reports are about. Nothing else. You get a one-time link to pass on; they
          choose their own password.
        </p>
        <Field label="Their name" htmlFor="staff-name">
          <TextInput id="staff-name" value={name} onChange={(event) => { setName(event.target.value); setError('') }} />
        </Field>
        <Field label="Email they will sign in with" htmlFor="staff-email">
          <TextInput
            id="staff-email"
            type="email"
            autoComplete="off"
            value={email}
            onChange={(event) => { setEmail(event.target.value); setExistingOwner(''); setError('') }}
          />
        </Field>
        <Field label="Their phone number" htmlFor="staff-phone">
          <TextInput id="staff-phone" type="tel" inputMode="numeric" value={phone} onChange={(event) => { setPhone(event.target.value); setError('') }} />
        </Field>

        {existingOwner && (
          <Callout tone="warning" icon={<AlertIcon className="size-4" />}>
            {existingOwner}
          </Callout>
        )}
        {error && (
          <Callout tone="danger" icon={<AlertIcon className="size-4" />}>
            {error}
          </Callout>
        )}

        <div className="flex gap-2">
          <Button variant="outline" className="flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="flex-1"
            loading={busy}
            disabled={!name.trim() || !email.trim() || !/^0\d{9}$/.test(phone)}
            onClick={() => void submit(Boolean(existingOwner))}
          >
            {existingOwner ? 'Yes, add it' : 'Add'}
          </Button>
        </div>
      </div>
    </Modal>
  )
}
