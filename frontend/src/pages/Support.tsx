import { useRef, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { api, ApiError, type IssueKind } from '../lib/api'
import { useStore } from '../state/store'
import { useShopPath } from '../lib/shopPath'
import { Button, Callout, Card, Field, Select, TextInput, Textarea } from '../components/ui'
import { CheckIcon, SupportIcon } from '../components/icons'

/**
 * What a client can pick from, in their words.
 *
 * The keys must match `ISSUE_KINDS` on the backend (`support/issue-kinds.ts`),
 * which holds the shorter label the support team sees in the subject line.
 *
 * `order` decides whether the form asks for an order reference: 'required'
 * for problems that cannot be looked into without one, 'optional' where it
 * helps, and absent where there is no order involved.
 */
const KINDS: {
  value: IssueKind
  label: string
  order?: 'required' | 'optional'
  /** What to put in the description, as the box's hint. */
  ask: string
  placeholder: string
}[] = [
  {
    value: 'not_delivered',
    label: 'I paid but did not receive what I bought',
    order: 'required',
    ask: 'When did you pay, and which number should have received it?',
    placeholder: 'I paid for MTN 5GB at 2pm for 024 000 0000 and it has not arrived',
  },
  {
    value: 'payment',
    label: 'My payment failed or I was charged wrongly',
    order: 'optional',
    ask: 'How much left your Mobile Money, when, and from which number?',
    placeholder: 'GHS 25 left my MoMo at 2pm but the page said the payment failed',
  },
  {
    value: 'wrong_number',
    label: 'I sent it to the wrong number',
    order: 'required',
    ask: 'Which number did it go to, and which number did you mean?',
    placeholder: 'I typed 024 000 0001 but meant 024 000 0000',
  },
  {
    value: 'refund',
    label: 'I am waiting for a refund',
    order: 'required',
    ask: 'What were you told about the refund, and when?',
    placeholder: 'My order failed on Monday and the money has not come back',
  },
  {
    value: 'checker',
    label: 'Problem with a result checker',
    order: 'required',
    ask: 'What happens when you use the serial number and PIN?',
    placeholder: 'The WAEC site says the PIN is invalid',
  },
  {
    value: 'account',
    label: 'I cannot log in or use my account',
    ask: 'What are you trying to do, and what happens instead?',
    placeholder: 'I asked for a password reset and no email has come',
  },
  {
    value: 'agent',
    label: 'Agent: my earnings or a withdrawal',
    ask: 'Which sale or withdrawal is it, how much, and when?',
    placeholder: 'I asked to withdraw GHS 200 on Friday and it has not been paid',
  },
  {
    value: 'other',
    label: 'Something else',
    order: 'optional',
    ask: 'Tell us what happened and what you expected.',
    placeholder: 'What went wrong?',
  },
]

type Errors = Partial<Record<'kind' | 'reference' | 'name' | 'phone' | 'email' | 'message', string>>

/**
 * Report a problem, as a form rather than an email address to write to.
 *
 * Public: the people who most need it are guest buyers with no account. The
 * report is emailed to the support inbox with the kind of problem first in
 * the subject, so whoever picks it up knows what it is before opening it.
 *
 * A link can pre-fill it: `?ref=JDC-...` for the order, `?kind=` for the
 * problem, which is how the track page hands over an order that went wrong.
 */
export default function Support() {
  const { session, sellerCode } = useStore()
  const shopPath = useShopPath()
  const [params] = useSearchParams()

  const linkedKind = KINDS.find((k) => k.value === params.get('kind'))?.value ?? ''
  const [kind, setKind] = useState<IssueKind | ''>(linkedKind)
  const [reference, setReference] = useState((params.get('ref') ?? '').toUpperCase())
  const [name, setName] = useState(session?.name ?? '')
  const [phone, setPhone] = useState(session?.phone ?? '')
  const [email, setEmail] = useState(session?.email ?? '')
  const [message, setMessage] = useState('')
  // Never shown to a person; see `ReportIssueDto.website` on the backend.
  const [website, setWebsite] = useState('')

  const [errors, setErrors] = useState<Errors>({})
  const [failure, setFailure] = useState('')
  const [busy, setBusy] = useState(false)
  const [sentTo, setSentTo] = useState<{ email: string | null; phone: string } | null>(null)

  const chosen = KINDS.find((k) => k.value === kind)
  const clear = (field: keyof Errors) => setErrors((current) => ({ ...current, [field]: undefined }))

  /**
   * An early look at whether the reference and number go together, so a typo
   * shows while the person is still on the form instead of after "Send".
   *
   * Advisory only, and only for somebody not signed in: it asks the same
   * public question the Track page does. A signed-in agent may report an order
   * they sold under a different number, which this would wrongly call a
   * mismatch, and the server makes the real decision when the report is sent.
   */
  const [check, setCheck] = useState<
    { state: 'idle' } | { state: 'checking' } | { state: 'found'; text: string } | { state: 'unmatched' }
  >({ state: 'idle' })
  const checkSeq = useRef(0)
  const resetCheck = () => {
    checkSeq.current += 1
    setCheck({ state: 'idle' })
  }
  const checkOrder = async () => {
    const ref = reference.trim()
    const digits = phone.replace(/\D/g, '')
    if (session || !chosen?.order || !/^[A-Za-z0-9-]{4,40}$/.test(ref) || !/^0\d{9}$/.test(digits)) return
    const mine = ++checkSeq.current
    setCheck({ state: 'checking' })
    try {
      const order = await api.trackOrder(ref, digits)
      if (mine === checkSeq.current) setCheck({ state: 'found', text: `${order.productName}, sent to ${order.recipient}` })
    } catch {
      if (mine === checkSeq.current) setCheck({ state: 'unmatched' })
    }
  }

  const submit = async () => {
    const digits = phone.replace(/\D/g, '')
    const found: Errors = {}
    if (!chosen) found.kind = 'Choose what the problem is about.'
    if (chosen?.order === 'required' && !reference.trim()) {
      found.reference = 'We need the order reference to look into this.'
    } else if (reference.trim() && !/^[A-Za-z0-9-]{4,40}$/.test(reference.trim())) {
      found.reference = 'That order reference does not look right.'
    }
    if (name.trim().length < 2) found.name = 'Tell us your name.'
    if (!/^0\d{9}$/.test(digits)) found.phone = 'A Ghana number needs 10 digits, starting with 0.'
    if (email.trim() && !/^\S+@\S+\.\S+$/.test(email.trim())) found.email = 'That email address does not look right.'
    if (message.trim().length < 10) found.message = 'Tell us a little more about what happened.'
    setErrors(found)
    if (!chosen || Object.keys(found).length > 0) return

    setBusy(true)
    setFailure('')
    try {
      await api.reportIssue({
        kind: chosen.value,
        name: name.trim(),
        phone: digits,
        email: email.trim() || undefined,
        reference: chosen.order && reference.trim() ? reference.trim() : undefined,
        message: message.trim(),
        shop: sellerCode ?? undefined,
        website: website || undefined,
      })
      setSentTo({ email: email.trim() || null, phone: digits })
    } catch (caught) {
      if (caught instanceof ApiError && caught.code === 'ORDER_NOT_MATCHED') {
        // About the reference, so it goes on the reference, not in a banner.
        setErrors({
          reference:
            chosen.order === 'optional'
              ? `${caught.message} If this is not about an order, you can leave the reference empty.`
              : caught.message,
        })
        setCheck({ state: 'unmatched' })
      } else {
        setFailure(caught instanceof ApiError ? caught.message : 'We could not send your report. Please try again.')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-10 sm:py-14">
      <div className="text-center">
        <span className="mx-auto flex size-12 items-center justify-center rounded-2xl bg-brand-50 dark:bg-brand-900/40 text-brand-700 dark:text-brand-300">
          <SupportIcon className="size-6" />
        </span>
        <h1 className="mt-4 text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-50">Report a problem</h1>
        <p className="mx-auto mt-2 max-w-sm text-slate-500 dark:text-slate-400">
          Tell us what went wrong and our support team will get back to you. No account needed.
        </p>
      </div>

      {sentTo ? (
        <div className="mt-6 space-y-4">
          <Callout tone="success" title="Your report has been sent" icon={<CheckIcon className="size-4" />}>
            {sentTo.email
              ? `Our support team will reply to ${sentTo.email}. Check your spam folder too.`
              : `Our support team will call or text you on ${sentTo.phone}.`}
          </Callout>
          <div className="flex flex-wrap gap-3">
            <Link to={shopPath('/track')}>
              <Button variant="secondary">Track an order</Button>
            </Link>
            <Button
              variant="ghost"
              onClick={() => {
                setSentTo(null)
                setMessage('')
                setReference('')
                setKind('')
              }}
            >
              Report something else
            </Button>
          </div>
        </div>
      ) : (
        <Card className="mt-6 p-5">
          <form
            noValidate
            className="space-y-4"
            onSubmit={(event) => {
              event.preventDefault()
              void submit()
            }}
          >
            <Field label="What is the problem about?" htmlFor="support-kind" error={errors.kind}>
              <Select
                id="support-kind"
                value={kind}
                onChange={(event) => {
                  setKind(event.target.value as IssueKind | '')
                  setErrors({})
                  resetCheck()
                }}
              >
                <option value="" disabled>
                  Choose one
                </option>
                {KINDS.map((option) => (
                  <option key={option.value} value={option.value}>
                    {option.label}
                  </option>
                ))}
              </Select>
            </Field>

            {chosen?.order && (
              <Field
                label={chosen.order === 'required' ? 'Order reference' : 'Order reference (if you have one)'}
                htmlFor="support-ref"
                hint="On your receipt. Looks like JDC-884120384."
                error={errors.reference}
              >
                <TextInput
                  id="support-ref"
                  placeholder="JDC-000000000"
                  value={reference}
                  onChange={(event) => {
                    setReference(event.target.value.toUpperCase())
                    clear('reference')
                    resetCheck()
                  }}
                  onBlur={() => void checkOrder()}
                  className="font-mono tracking-wide uppercase"
                />
              </Field>
            )}

            {chosen?.order && check.state !== 'idle' && !errors.reference && (
              <p
                role="status"
                className={
                  check.state === 'found'
                    ? 'text-sm font-semibold text-emerald-700 dark:text-emerald-400'
                    : check.state === 'unmatched'
                      ? 'text-sm font-semibold text-amber-700 dark:text-amber-400'
                      : 'text-sm text-slate-500 dark:text-slate-400'
                }
              >
                {check.state === 'checking' && 'Checking your order…'}
                {check.state === 'found' && `✓ Found your order: ${check.text}`}
                {check.state === 'unmatched' &&
                  'We cannot match this reference to that phone number. Check the reference on your receipt, and use the number you bought with.'}
              </p>
            )}

            <Field
              label="What happened?"
              htmlFor="support-message"
              hint={chosen?.ask ?? 'The more detail you give, the faster we can sort it out.'}
              error={errors.message}
            >
              <Textarea
                id="support-message"
                rows={5}
                maxLength={2000}
                placeholder={chosen?.placeholder ?? 'What went wrong?'}
                value={message}
                onChange={(event) => {
                  setMessage(event.target.value)
                  clear('message')
                }}
              />
            </Field>

            <Field label="Your name" htmlFor="support-name" error={errors.name}>
              <TextInput
                id="support-name"
                autoComplete="name"
                maxLength={80}
                value={name}
                onChange={(event) => {
                  setName(event.target.value)
                  clear('name')
                }}
              />
            </Field>

            <Field
              label="Your phone number"
              htmlFor="support-phone"
              hint="The one you paid or bought with, so we can find your order."
              error={errors.phone}
            >
              <TextInput
                id="support-phone"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="024 000 0000"
                value={phone}
                onChange={(event) => {
                  setPhone(event.target.value)
                  clear('phone')
                  resetCheck()
                }}
                onBlur={() => void checkOrder()}
              />
            </Field>

            <Field
              label="Your email (optional)"
              htmlFor="support-email"
              hint="We reply here if you give one. Otherwise we call or text your number."
              error={errors.email}
            >
              <TextInput
                id="support-email"
                type="email"
                autoComplete="email"
                maxLength={120}
                placeholder="you@example.com"
                value={email}
                onChange={(event) => {
                  setEmail(event.target.value)
                  clear('email')
                }}
              />
            </Field>

            {/* Off screen and out of the tab order, so only a script fills it in. */}
            <div aria-hidden="true" className="absolute -left-[9999px] size-px overflow-hidden">
              <label htmlFor="support-website">Website</label>
              <input
                id="support-website"
                name="website"
                type="text"
                tabIndex={-1}
                autoComplete="off"
                value={website}
                onChange={(event) => setWebsite(event.target.value)}
              />
            </div>

            {failure && (
              <Callout tone="danger" title="Your report was not sent">
                {failure}
              </Callout>
            )}

            <Button type="submit" block size="lg" loading={busy} disabled={busy}>
              Send report
            </Button>
          </form>
        </Card>
      )}
    </div>
  )
}
