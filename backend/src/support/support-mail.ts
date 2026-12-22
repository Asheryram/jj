import type { AuthUser } from '../common/auth'
import type { Mail } from '../mail/mailer.service'
import { escape, wrap } from '../mail/templates'
import { ISSUE_KINDS, type IssueKind } from './issue-kinds'

export interface IssueReport {
  kind: IssueKind
  name: string
  phone: string
  email?: string
  reference?: string
  message: string
  shop?: string
  website?: string
}

/** What support needs to see about an order without opening the admin. Never the voucher serial or PIN. */
export interface OrderFacts {
  reference: string
  productName: string
  network: string | null
  recipient: string
  /** In pesewas. */
  salePrice: number
  status: 'awaiting_payment' | 'pending' | 'processing' | 'awaiting_approval' | 'completed' | 'failed'
  refunded: boolean
  buyerPhone: string
  soldByAgentName: string | null
  createdAt: Date
  completedAt: Date | null
}

/**
 * How the reporter was tied to the order. A report naming an order that the
 * reporter cannot be tied to is refused before any email is written (see
 * `SupportService.verifiedOrder`), so an email only ever carries an order
 * that was checked, and says how.
 */
export type OrderVerification = 'phone' | 'seller' | 'account'

export type OrderLookup =
  | { state: 'none' }
  | { state: 'found'; order: OrderFacts; verifiedBy: OrderVerification }

const VERIFIED_TEXT: Record<OrderVerification, string> = {
  phone: 'Checked: the reference and the number they gave match this order',
  seller: 'Checked: reported by the agent who sold this order',
  account: 'Checked: reported from the account that bought this order',
}

export interface SupportMailContext {
  /** Who the brief was handed to, so it is clear one person owns this. */
  assignedTo?: string
  lookup?: OrderLookup
  /** Where to open the order in the admin, when it was found. */
  adminLink?: string
  /** For "3 h ago"; injectable so the output is testable. */
  now?: Date
}

type Tone = { bg: string; fg: string; bar: string }

const TONES: Record<'red' | 'amber' | 'green' | 'blue' | 'purple' | 'slate', Tone> = {
  red: { bg: '#fef2f2', fg: '#b91c1c', bar: '#ef4444' },
  amber: { bg: '#fffbeb', fg: '#b45309', bar: '#f59e0b' },
  green: { bg: '#f0fdf4', fg: '#15803d', bar: '#22c55e' },
  blue: { bg: '#eff6ff', fg: '#1d4ed8', bar: '#3b82f6' },
  purple: { bg: '#f5f3ff', fg: '#6d28d9', bar: '#8b5cf6' },
  slate: { bg: '#f1f5f9', fg: '#475569', bar: '#94a3b8' },
}

/**
 * Money is involved, or somebody is waiting on goods they paid for: red, so it
 * stands out in a list of tickets. An account problem blocks a person but loses
 * nobody money, an agent's earnings are their own category, the rest is grey.
 */
const KIND_TONE: Record<IssueKind, Tone> = {
  not_delivered: TONES.red,
  payment: TONES.red,
  wrong_number: TONES.red,
  refund: TONES.red,
  checker: TONES.amber,
  account: TONES.blue,
  agent: TONES.purple,
  other: TONES.slate,
}

const STATUS: Record<OrderFacts['status'], { label: string; tone: Tone }> = {
  awaiting_payment: { label: 'Not paid yet', tone: TONES.slate },
  pending: { label: 'Waiting to be sent', tone: TONES.amber },
  processing: { label: 'With the supplier', tone: TONES.amber },
  awaiting_approval: { label: 'On hold: number approval', tone: TONES.amber },
  completed: { label: 'Delivered', tone: TONES.green },
  failed: { label: 'Failed', tone: TONES.red },
}

/**
 * The email itself. Exported and pure so it can be tested without a server.
 *
 * The subject leads with the kind in brackets, then whatever identifies the
 * case, so the inbox reads as a sorted list before anything is opened:
 * "[Not delivered] JDC-884120384, Ama Mensah (0241234567)".
 *
 * The body is ordered by what the person answering needs, not by how the form
 * collected it: what the client said, then anything that should change how
 * carefully it is handled, then one tap to call or message them, then the order
 * as the system sees it, and last who they are. It used to be a grey table of
 * everything with the message underneath, which left the reader to open the
 * admin and find the order before they could start.
 */
export function supportBrief(
  to: string,
  input: IssueReport,
  user?: AuthUser,
  context: SupportMailContext = {},
): Mail {
  const kind = ISSUE_KINDS[input.kind]
  const tone = KIND_TONE[input.kind]
  const now = context.now ?? new Date()
  const name = oneLine(input.name)
  const firstName = name.split(' ')[0]
  const email = input.email?.trim() || null
  const reference = input.reference?.trim().toUpperCase() || null
  const message = input.message.trim()
  const lookup: OrderLookup = context.lookup ?? { state: 'none' }
  const order = lookup.state === 'found' ? lookup.order : null

  const subject = `[${kind.label}] ${reference ? `${reference}, ` : ''}${name} (${input.phone})`

  const flags = flagsFor(input, lookup, now)
  const signedIn = user
    ? `${user.name} (${user.role}, code ${user.referralCode}, ${user.phone})`
    : 'Not signed in (guest)'

  const greeting = `Hello ${firstName}, this is JKBK DATA HUB support about your ${kind.label.toLowerCase()}${
    reference ? ` (${reference})` : ''
  }.`
  const call = `tel:${input.phone}`
  const whatsapp = `https://wa.me/233${input.phone.slice(1)}?text=${encodeURIComponent(greeting)}`

  // ── Plain text: what a filter, a watch and a client without images read ──
  const text = [
    `${kind.label.toUpperCase()}: ${name} needs help`,
    '',
    'WHAT THEY SAID',
    message,
    '',
    ...(flags.length ? ['CHECK FIRST', ...flags.map((flag) => `- ${flag.text}`), ''] : []),
    'REACH THEM',
    `Phone: ${spaced(input.phone)}`,
    `WhatsApp: ${whatsapp}`,
    `Email: ${email ?? 'Not given, reach them by phone'}`,
    '',
    ...(order
      ? [
          `ORDER ${order.reference}`,
          VERIFIED_TEXT[(lookup as { verifiedBy: OrderVerification }).verifiedBy],
          `Status: ${statusText(order)}`,
          `Bundle: ${order.productName}`,
          `Sent to: ${spaced(order.recipient)}`,
          `Paid: ${ghs(order.salePrice)}`,
          `Placed: ${when(order.createdAt, now)}`,
          `Sold through: ${order.soldByAgentName ?? 'Direct, no agent'}`,
          ...(context.adminLink ? [`Open in admin: ${context.adminLink}`] : []),
          '',
        ]
      : []),
    'ABOUT THEM',
    ...(context.assignedTo ? [`Handled by: ${context.assignedTo}`] : []),
    `Name: ${name}`,
    `Problem: ${kind.label}`,
    `Signed in as: ${signedIn}`,
    ...(input.shop ? [`Shop they were in: ${input.shop}`] : []),
    '',
    email
      ? `Replying to this email writes to ${email}.`
      : 'They gave no email address, so a reply to this email reaches nobody. Call or text them.',
  ].join('\n')

  // ── HTML ──
  const pill = (label: string, t: Tone) =>
    `<span style="display:inline-block;background:${t.bg};color:${t.fg};border-radius:99px;padding:3px 11px;font-size:12px;font-weight:700;line-height:1.5">${escape(label)}</span>`

  const button = (href: string, label: string, bg: string, color = '#ffffff') =>
    `<a href="${escape(href)}" style="display:inline-block;background:${bg};color:${color};text-decoration:none;font-weight:600;font-size:14px;padding:11px 18px;border-radius:10px;margin:0 8px 8px 0">${escape(label)}</a>`

  const row = (label: string, value: string) => `<tr>
      <td style="padding:6px 14px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top;font-size:13px">${escape(label)}</td>
      <td style="padding:6px 0;color:#0f172a;font-weight:600;font-size:14px">${value}</td>
    </tr>`

  const flagsHtml = flags
    .map((flag) => {
      const t = flag.level === 'warn' ? TONES.amber : TONES.blue
      return `<div style="background:${t.bg};border-left:4px solid ${t.bar};border-radius:8px;padding:10px 12px;margin:0 0 8px;font-size:13px;line-height:1.5;color:${t.fg};font-weight:600">${escape(flag.text)}</div>`
    })
    .join('')

  const orderHtml = order
    ? `<div style="border:1px solid #e2e8f0;border-radius:12px;padding:14px 16px;margin:0 0 18px">
        <table role="presentation" style="width:100%;border-collapse:collapse;margin:0 0 6px"><tr>
          <td style="font-size:12px;font-weight:700;letter-spacing:.04em;color:#64748b">ORDER ${escape(order.reference)}</td>
          <td style="text-align:right">${pill(statusText(order), STATUS[order.status].tone)}</td>
        </tr></table>
        <p style="margin:0 0 6px;font-size:13px;font-weight:600;color:#15803d">&#10003; ${escape(VERIFIED_TEXT[(lookup as { verifiedBy: OrderVerification }).verifiedBy])}</p>
        <table role="presentation" style="width:100%;border-collapse:collapse">
          ${row('Bundle', escape(order.productName))}
          ${row('Sent to', escape(spaced(order.recipient)))}
          ${row('Paid', escape(ghs(order.salePrice)))}
          ${row('Placed', escape(when(order.createdAt, now)))}
          ${row('Sold through', escape(order.soldByAgentName ?? 'Direct, no agent'))}
        </table>
        ${context.adminLink ? `<p style="margin:10px 0 0;font-size:13px"><a href="${escape(context.adminLink)}" style="color:#0b3b8f;font-weight:600">Open this order in the admin &rarr;</a></p>` : ''}
      </div>`
    : ''

  const html = wrap(
    'JKBK DATA HUB',
    `${name} needs help`,
    `<p style="margin:0 0 16px">${pill(kind.label, tone)}${reference ? ` <span style="font-size:13px;color:#64748b;margin-left:6px">${escape(reference)}</span>` : ''}</p>
     <div style="background:${tone.bg};border-left:4px solid ${tone.bar};border-radius:10px;padding:14px 16px;margin:0 0 18px">
       <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.04em;color:${tone.fg}">WHAT THEY SAID</p>
       <div style="font-size:15px;line-height:1.6;color:#0f172a;white-space:pre-wrap">${escape(message)}</div>
     </div>
     ${flagsHtml ? `<div style="margin:0 0 10px">${flagsHtml}</div>` : ''}
     <div style="margin:0 0 10px">
       ${button(call, `Call ${spaced(input.phone)}`, '#0b3b8f')}${button(whatsapp, 'WhatsApp them', '#16a34a')}${email ? button(`mailto:${email}`, 'Email them', '#ffffff', '#0b3b8f').replace('border-radius:10px', 'border-radius:10px;border:1px solid #0b3b8f') : ''}
     </div>
     ${orderHtml}
     <table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8f0">
       ${context.assignedTo ? row('Handled by', escape(context.assignedTo)) : ''}
       ${row('Name', escape(name))}
       ${row('Phone', escape(spaced(input.phone)))}
       ${row('Email', email ? escape(email) : '<span style="color:#b45309">Not given, reach them by phone</span>')}
       ${row('Signed in as', escape(signedIn))}
       ${input.shop ? row('Shop they were in', escape(input.shop)) : ''}
     </table>`,
    email
      ? `Sent from the Report a problem form. Replying to this email writes to ${escape(email)}.`
      : 'Sent from the Report a problem form. They gave no email address, so call or text them rather than replying.',
  )

  // Staff only, so no Reply-To: an answer to this goes to staff, never to the customer.
  return { to, subject: `[Staff brief] ${subject}`, text, html }
}

/**
 * The email that becomes the help desk ticket.
 *
 * Written on the assumption that the customer will read all of it. Desk
 * quotes the original message under every reply, so whatever is in here goes
 * back to them: it holds only what they told us, and nothing we know about
 * them or their order. The rest (order status, who sold it, call and WhatsApp
 * buttons, the admin link, flags) is `supportBrief`, which goes to staff only.
 */
export function supportMail(inbox: string, input: IssueReport, user?: AuthUser, context: SupportMailContext = {}): Mail {
  void user
  void context
  const kind = ISSUE_KINDS[input.kind]
  const tone = KIND_TONE[input.kind]
  const name = oneLine(input.name)
  const email = input.email?.trim() || null
  const reference = input.reference?.trim().toUpperCase() || null
  const message = input.message.trim()
  const subject = `[${kind.label}] ${reference ? `${reference}, ` : ''}${name} (${input.phone})`

  const text = [
    `${kind.label}${reference ? `, order ${reference}` : ''}`,
    '',
    'What you told us:',
    message,
    '',
    `Name: ${name}`,
    `Phone: ${spaced(input.phone)}`,
    `Email: ${email ?? 'Not given'}`,
  ].join('\n')

  const row = (label: string, value: string) => `<tr>
      <td style="padding:6px 14px 6px 0;color:#64748b;white-space:nowrap;vertical-align:top;font-size:13px">${escape(label)}</td>
      <td style="padding:6px 0;color:#0f172a;font-weight:600;font-size:14px">${value}</td>
    </tr>`

  const html = wrap(
    'JKBK DATA HUB',
    'Your report',
    `<p style="margin:0 0 16px"><span style="display:inline-block;background:${tone.bg};color:${tone.fg};border-radius:99px;padding:3px 11px;font-size:12px;font-weight:700">${escape(kind.label)}</span>${reference ? ` <span style="font-size:13px;color:#64748b;margin-left:6px">${escape(reference)}</span>` : ''}</p>
     <div style="background:${tone.bg};border-left:4px solid ${tone.bar};border-radius:10px;padding:14px 16px;margin:0 0 18px">
       <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:.04em;color:${tone.fg}">WHAT YOU TOLD US</p>
       <div style="font-size:15px;line-height:1.6;color:#0f172a;white-space:pre-wrap">${escape(message)}</div>
     </div>
     <table role="presentation" style="width:100%;border-collapse:collapse;border-top:1px solid #e2e8f0">
       ${row('Name', escape(name))}
       ${row('Phone', escape(spaced(input.phone)))}
       ${row('Email', email ? escape(email) : 'Not given')}
     </table>`,
    'Sent from the Report a problem form on JKBK DATA HUB.',
  )

  return { to: inbox, subject, text, html, ...(email ? { replyTo: email } : {}) }
}

/**
 * Things worth knowing before acting, from facts the system holds. Each is
 * stated as a fact about the record, never as a verdict on the person.
 */
function flagsFor(input: IssueReport, lookup: OrderLookup, now: Date): { level: 'warn' | 'info'; text: string }[] {
  const flags: { level: 'warn' | 'info'; text: string }[] = []

  if (lookup.state === 'none') {
    // Only possible where a reference is optional; say so, because nothing
    // below was checked against an order.
    if (ISSUE_KINDS[input.kind].aboutAnOrder) {
      flags.push({ level: 'warn', text: 'No order reference was given, so nothing here has been checked against an order. Ask for it.' })
    }
    return flags
  }

  const order = lookup.order
  if (lookup.verifiedBy === 'phone' && !samePhone(input.phone, order.buyerPhone)) {
    flags.push({ level: 'info', text: `They gave the number it was sent to, not the buyer's (${mask(order.buyerPhone)}).` })
  }
  if (input.kind === 'not_delivered' && order.status === 'completed') {
    flags.push({
      level: 'info',
      text: `Our records say this was delivered${order.completedAt ? ` ${when(order.completedAt, now)}` : ''}. Ask them to check the number it went to.`,
    })
  }
  if (input.kind === 'refund' && order.status !== 'failed') {
    flags.push({ level: 'info', text: `This order is not marked failed (${STATUS[order.status].label.toLowerCase()}), so no refund is waiting on it.` })
  }
  if (input.kind === 'refund' && order.status === 'failed' && order.refunded) {
    flags.push({ level: 'info', text: 'A refund for this order has already been sent.' })
  }
  return flags
}

function statusText(order: OrderFacts): string {
  if (order.status === 'failed') return order.refunded ? 'Failed, refunded' : 'Failed, not refunded yet'
  return STATUS[order.status].label
}

/** A name ends up in the subject line, where a line break would start a new header. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function ghs(pesewas: number): string {
  return `GHS ${(pesewas / 100).toFixed(2)}`
}

/** 0241234567 as 024 123 4567, which is how people read and say it. */
function spaced(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 ? `${digits.slice(0, 3)} ${digits.slice(3, 6)} ${digits.slice(6)}` : phone
}

/** The buyer's number, mostly hidden: enough to recognise it, not to copy it into another inbox. */
function mask(phone: string): string {
  const digits = phone.replace(/\D/g, '')
  return digits.length === 10 ? `${digits.slice(0, 3)} •••• ${digits.slice(7)}` : 'a different number'
}

/** Compared on the last nine digits, so 0241234567 and +233241234567 are the same number. */
export function samePhone(a: string, b: string): boolean {
  const last = (value: string) => value.replace(/\D/g, '').slice(-9)
  return last(a).length === 9 && last(a) === last(b)
}

function when(date: Date, now: Date): string {
  const clock = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Africa/Accra',
    day: 'numeric',
    month: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
  const minutes = Math.max(0, Math.round((now.getTime() - date.getTime()) / 60_000))
  const ago =
    minutes < 60 ? `${minutes} min ago` : minutes < 60 * 48 ? `${Math.round(minutes / 60)} h ago` : `${Math.round(minutes / 1440)} days ago`
  return `${clock}, ${ago}`
}
