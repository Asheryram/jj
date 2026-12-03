import { Injectable, Logger } from '@nestjs/common'
import { ConfigService } from '@nestjs/config'
import type { AuthUser } from '../common/auth'
import { DomainError } from '../common/domain-errors'
import { MailerService, type Mail } from '../mail/mailer.service'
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

export const DEFAULT_SUPPORT_INBOX = 'support@jkbkdatahub.com'

/**
 * Problem reports from clients, sent to the support inbox as email.
 *
 * Email, not a table and an admin screen: the support inbox already feeds the
 * help desk, which is where tickets are assigned, answered and closed. A
 * second queue inside the app would be one more place to check and nothing
 * the help desk does not already do. (`FeedbackReport` is the in-app queue,
 * and it is for agents talking to admin about the app itself.)
 */
@Injectable()
export class SupportService {
  private readonly log = new Logger(SupportService.name)

  constructor(
    private readonly mailer: MailerService,
    private readonly config: ConfigService,
  ) {}

  /** SUPPORT_INBOX overrides where reports go. */
  get inbox(): string {
    return this.config.get<string>('SUPPORT_INBOX')?.trim() || DEFAULT_SUPPORT_INBOX
  }

  async report(input: IssueReport, user?: AuthUser): Promise<{ sent: true }> {
    /**
     * The hidden field was filled in, so this is a script. Answered exactly
     * like a real report, so it learns nothing and does not adapt, and
     * nothing is sent.
     */
    if (input.website?.trim()) {
      this.log.warn('support report dropped: the hidden field was filled in')
      return { sent: true }
    }

    const mail = supportMail(this.inbox, input, user)
    const result = await this.mailer.send(mail)

    /**
     * The one place a failed send IS the caller's problem. Everywhere else
     * mail is a side effect and must not fail the thing that triggered it;
     * here the email is the whole request, and telling somebody their report
     * was sent when it was not leaves them waiting on a reply that will never
     * come. The mailer has already written the unsent report to the log.
     */
    if (!result.sent) {
      throw new DomainError(
        'SUPPORT_NOT_SENT',
        `We could not send your report just now. Please try again in a few minutes, or email ${this.inbox} directly.`,
        503,
      )
    }

    this.log.log(`support report (${input.kind}) from ${input.phone} sent to ${this.inbox}`)
    return { sent: true }
  }
}

/**
 * The email itself. Exported and pure so it can be tested without a server.
 *
 * The subject leads with the kind in brackets, then whatever identifies the
 * case, so the inbox reads as a sorted list before anything is opened:
 * "[Not delivered] JDC-884120384, Ama Mensah (0241234567)".
 */
export function supportMail(inbox: string, input: IssueReport, user?: AuthUser): Mail {
  const kind = ISSUE_KINDS[input.kind]
  const name = oneLine(input.name)
  const email = input.email?.trim() || null
  const reference = input.reference?.trim().toUpperCase() || null
  const message = input.message.trim()

  const rows: [string, string][] = [
    ['Problem', kind.label],
    ['Name', name],
    ['Phone', input.phone],
    ['Email', email ?? 'Not given, reach them by phone'],
  ]
  if (reference) rows.push(['Order reference', reference])
  if (input.shop) rows.push(['Shop they were in', input.shop])
  // From the sign-in token, not typed into the form, so it can be relied on.
  rows.push([
    'Signed in as',
    user ? `${user.name} (${user.role}, code ${user.referralCode}, ${user.phone})` : 'Not signed in (guest)',
  ])

  const subject = `[${kind.label}] ${reference ? `${reference}, ` : ''}${name} (${input.phone})`

  const text = [
    ...rows.map(([label, value]) => `${label}: ${value}`),
    '',
    'What happened:',
    message,
    '',
    email
      ? `Replying to this email writes to ${email}.`
      : 'They gave no email address, so a reply to this email reaches nobody. Call or text them.',
  ].join('\n')

  const table = rows
    .map(
      ([label, value]) => `<tr>
        <td style="padding:7px 12px 7px 0;border-top:1px solid #e2e8f0;color:#64748b;white-space:nowrap;vertical-align:top">${escape(label)}</td>
        <td style="padding:7px 0;border-top:1px solid #e2e8f0;color:#0f172a;font-weight:600">${escape(value)}</td>
      </tr>`,
    )
    .join('')

  const html = wrap(
    'JKBK DATA HUB',
    `${kind.label}: a client reported a problem`,
    `<table style="width:100%;border-collapse:collapse;font-size:14px;line-height:1.5;margin:0 0 18px">${table}</table>
     <p style="margin:0 0 6px;font-size:13px;color:#64748b">What happened</p>
     <div style="background:#f8fafc;border-radius:10px;padding:14px;font-size:14px;line-height:1.6;color:#1e293b;white-space:pre-wrap">${escape(message)}</div>`,
    email
      ? `Sent from the Report a problem form. Replying to this email writes to ${escape(email)}.`
      : 'Sent from the Report a problem form. They gave no email address, so call or text them rather than replying.',
  )

  return { to: inbox, subject, text, html, ...(email ? { replyTo: email } : {}) }
}

/** A name ends up in the subject line, where a line break would start a new header. */
function oneLine(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}
