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
  not_delivered: { label: 'Not delivered', aboutAnOrder: true, orderRequired: true },
  // A failed payment may never have become an order, so a reference is welcome, not demanded.
  payment: { label: 'Payment problem', aboutAnOrder: true, orderRequired: false },
  wrong_number: { label: 'Wrong number', aboutAnOrder: true, orderRequired: true },
  refund: { label: 'Refund', aboutAnOrder: true, orderRequired: true },
  checker: { label: 'Result checker', aboutAnOrder: true, orderRequired: true },
  account: { label: 'Account or login', aboutAnOrder: false, orderRequired: false },
  agent: { label: 'Agent earnings or withdrawal', aboutAnOrder: false, orderRequired: false },
  other: { label: 'Other', aboutAnOrder: false, orderRequired: false },
} as const

export type IssueKind = keyof typeof ISSUE_KINDS

export const ISSUE_KIND_KEYS = Object.keys(ISSUE_KINDS) as IssueKind[]
