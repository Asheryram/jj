/**
 * The kinds of problem a client can report, the whole point of the form.
 *
 * A free-text "contact us" box makes whoever reads the inbox work out what
 * each message is about before they can start on it. Here the client says
 * which kind it is, the form asks for what that kind needs (an order
 * reference for anything about an order), and the kind leads the email's
 * subject, so the help desk can sort, filter and route on it.
 *
 * `label` is what the support team reads in the subject line. The wording the
 * client picks from lives in the front end (`pages/Support.tsx`) and must list
 * the same keys.
 */
export const ISSUE_KINDS = {
  not_delivered: { label: 'Not delivered', aboutAnOrder: true },
  payment: { label: 'Payment problem', aboutAnOrder: true },
  wrong_number: { label: 'Wrong number', aboutAnOrder: true },
  refund: { label: 'Refund', aboutAnOrder: true },
  checker: { label: 'Result checker', aboutAnOrder: true },
  account: { label: 'Account or login', aboutAnOrder: false },
  agent: { label: 'Agent earnings or withdrawal', aboutAnOrder: false },
  other: { label: 'Other', aboutAnOrder: false },
} as const

export type IssueKind = keyof typeof ISSUE_KINDS

export const ISSUE_KIND_KEYS = Object.keys(ISSUE_KINDS) as IssueKind[]
