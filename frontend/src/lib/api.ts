import type { SupplierCode } from './suppliers'
import type {
  AgentPrice,
  Category,
  ChatTurn,
  Earning,
  Network,
  Order,
  OrderStatus,
  PlatformUser,
  Product,
  Role,
  Session,
  SubAgent,
  Transaction,
  WithdrawalRequest,
  WithdrawalStatus,
} from '../data/types'
import type { PricingAgent } from './pricing'
import type { UserStatus } from '../data/types'

/**
 * HTTP client for the NestJS API. The only source of data in the app.
 *
 * `VITE_API_URL` points at the API. It falls back to a same-origin `/api`, which
 * is the shape of a production deployment where the SPA and the API sit behind
 * one host and no build-time URL has to be baked in.
 */
export const API_URL = (
  (import.meta.env.VITE_API_URL as string | undefined) ?? '/api'
).replace(/\/$/, '')

/**
 * Is the API behind a free dev tunnel?
 *
 * ngrok's free plan answers the first request from a browser with its own HTML
 * interstitial instead of passing it through. To `fetch` that is a 200 full of
 * HTML where JSON was expected, so every call fails in a way that looks like the
 * API is broken rather than like a tunnel is in the way. One documented header
 * opts out of it.
 *
 * Matched on the host rather than sent always, so a real deployment does not
 * carry a header addressed to a vendor that is not involved.
 */
const THROUGH_TUNNEL =
  /\.(ngrok-free\.(app|dev)|ngrok\.(app|io)|trycloudflare\.com|loca\.lt)$/.test(
    (() => {
      try {
        return new URL(API_URL).hostname
      } catch {
        return '' // a relative '/api', same origin, no tunnel involved
      }
    })(),
  )

/**
 * Resolve a path the API gave us against the API's own origin.
 *
 * The server returns logo paths as `/api/branding/logo/:key`, relative, because
 * it has no business knowing its public address. That is correct same-origin, and
 * wrong the moment the app and the API are on different hosts: the browser asks
 * Vercel for it, the single-page-app catch-all answers with `index.html`, and an
 * `<img>` receives HTML. It fails as a blank logo with a 200 status, which is why
 * it looked like the upload had not worked.
 *
 * Used for anything the browser fetches *by URL* rather than through `request`:
 * images, downloads, since those never pass through the client that already knows
 * where the API lives.
 */
export function apiAsset(path: string | null): string | null {
  if (!path) return path
  if (/^(https?:|data:|blob:)/.test(path)) return path
  // API_URL is the API base and ends in `/api`; the path starts with it too.
  const origin = API_URL.replace(/\/api$/, '')
  return `${origin}${path.startsWith('/') ? '' : '/'}${path}`
}

const TOKEN_KEY = 'jdc.token'

export const token = {
  get: () => localStorage.getItem(TOKEN_KEY),
  set: (value: string) => localStorage.setItem(TOKEN_KEY, value),
  clear: () => localStorage.removeItem(TOKEN_KEY),
}

/**
 * An error carrying the API's stable code alongside the sentence meant for the
 * user. NFR-4.3, components show `message` and never build copy from `code`.
 */
/** What anyone may learn: whether selling is paused, and how far. Nothing about money. */
export interface PublicLicenseStatus {
  level: 'ok' | 'restricted' | 'suspended'
  /** While paused: what the business wants the public told, in its own words. */
  notice?: string
  /** Only if the owner turned it on: selling pauses within a day. */
  pausesSoon?: boolean
}

export type LicenseStage = 'active' | 'grace' | 'restricted' | 'suspended'

/** The admin's full view of the subscription, from /license/admin. */
export interface AdminLicenseStatus {
  configured: boolean
  /** Whether a lapsed subscription really blocks anything, or is only reported. */
  enforced: boolean
  source: 'disabled' | 'misconfigured' | 'unverified' | 'live' | 'cached' | 'unreachable' | 'stale'
  stage: LicenseStage
  paused: boolean
  exempt: boolean
  message: string
  payUrl: string | null
  /** One payment for every invoice waiting, when there are two or more. */
  payAllUrl?: string | null
  /** The app, as the invoicing application knows it. */
  project: string
  /** Everything this app has to keep paying for. Amounts in pesewas. */
  subscriptions: {
    name: string
    amount: number
    currency: string
    interval: string
    stage: LicenseStage
    dueAt: string
    mode: string
    /** The end of a free trial, while there is one. */
    trialUntil: string | null
    /** A price change on the way. */
    nextAmount: number | null
    nextAmountFrom: string | null
  }[]
  /** What the public is told while paused (set in the invoicing app). */
  publicNotice: string
  /** Every invoice for this app still waiting to be paid. */
  invoices: {
    number: string
    /** What is still owed, after any part payments. */
    amount: number
    total: number
    paid: number
    /** A one-time item rather than a renewal, and whether leaving it unpaid can limit the app. */
    oneTime: boolean
    pausesProject: boolean
    currency: string
    dueDate: string | null
    periodStart: string | null
    periodEnd: string | null
    description: string
    subscription: string | null
    payUrl: string | null
  }[]
  dueAt: string | null
  graceEndsAt: string | null
  suspendsAt: string | null
  daysUntilDue: number | null
  lastCheckedAt: string | null
  lastAttemptAt: string | null
  lastError: string | null
}

/** The kinds of problem the support form offers; mirrors `ISSUE_KINDS` on the backend. */
export type IssueKind =
  | 'not_delivered'
  | 'payment'
  | 'wrong_number'
  | 'refund'
  | 'checker'
  | 'account'
  | 'agent'
  | 'other'

export class ApiError extends Error {
  // Declared as fields rather than constructor parameter properties: the app
  // builds with `erasableSyntaxOnly`, which forbids the shorthand.
  readonly code: string
  readonly status: number
  readonly detail?: Record<string, unknown>

  constructor(code: string, message: string, status: number, detail?: Record<string, unknown>) {
    super(message)
    this.name = 'ApiError'
    this.code = code
    this.status = status
    this.detail = detail
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE'
  body?: unknown
  /**
   * A multipart upload, for the one thing that needs it, a logo.
   *
   * Mutually exclusive with `body`. The Content-Type header is deliberately NOT
   * set: the browser has to add its own multipart boundary, and setting the type
   * by hand strips it and produces a body the server cannot parse.
   */
  form?: FormData
  /** Send the stored token. On by default; login and register opt out. */
  auth?: boolean
  signal?: AbortSignal
}

/** Reads give up after 30 seconds; anything that changes something gets longer than the server's own 30-second waits on Paystack or a provider, so a payout or refund is never reported failed while it still goes through. */
const READ_TIMEOUT_MS = 30_000
const WRITE_TIMEOUT_MS = 120_000

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, form, auth = true, signal } = options
  const headers: Record<string, string> = {}

  if (body !== undefined) headers['Content-Type'] = 'application/json'
  if (THROUGH_TUNNEL) headers['ngrok-skip-browser-warning'] = 'true'

  const stored = auth ? token.get() : null
  if (stored) headers.Authorization = `Bearer ${stored}`

  /**
   * One try, given up after a time limit. On weak mobile data a request could
   * otherwise hang for ever, leaving a page spinning until someone reloaded it.
   * The caller's own `signal` still cancels it.
   */
  const attempt = async (): Promise<Response> => {
    const controller = new AbortController()
    let timedOut = false
    const timer = setTimeout(() => {
      timedOut = true
      controller.abort()
    }, method === 'GET' ? READ_TIMEOUT_MS : WRITE_TIMEOUT_MS)
    const cancel = () => controller.abort()
    signal?.addEventListener('abort', cancel)
    try {
      return await fetch(`${API_URL}${path}`, {
        method,
        headers,
        body: form ?? (body === undefined ? undefined : JSON.stringify(body)),
        signal: controller.signal,
      })
    } catch (error) {
      if (signal?.aborted) throw error
      // A dead API and no network look the same from here. Say the useful thing:
      // on Ghana 4G this is usually the connection, and retrying is right.
      throw timedOut
        ? new ApiError('TIMEOUT', 'The server is taking too long to answer. Check your connection and try again.', 0)
        : new ApiError('NETWORK', 'We could not reach the server. Check your connection and try again.', 0)
    } finally {
      clearTimeout(timer)
      signal?.removeEventListener('abort', cancel)
    }
  }

  let response: Response
  try {
    response = await attempt()
  } catch (error) {
    // A read is safe to ask twice: one more try after a dropped connection or a
    // time-out. Anything that changes something is never sent twice from here.
    const retriable = method === 'GET' && error instanceof ApiError && (error.code === 'NETWORK' || error.code === 'TIMEOUT')
    if (!retriable || signal?.aborted) throw error
    await new Promise((resolve) => setTimeout(resolve, 1500))
    response = await attempt()
  }

  if (response.status === 204) return undefined as T

  /**
   * A 200 that is not JSON means we are not talking to the API.
   *
   * The specific way this happens: with `VITE_API_URL` unset the base falls back
   * to a relative `/api`, and on a static host the single-page-app catch-all
   * rewrite answers `/api/anything` with `index.html`, a perfectly successful
   * 200 full of HTML. Parsing it yields null, and the app used to report "check
   * your connection", which blames the reader's network for a deployment
   * setting. Worth its own message because the fix is precise and nothing else
   * on the page will work until it is done.
   */
  const contentType = response.headers.get('content-type') ?? ''
  if (response.ok && contentType.includes('html')) {
    throw new ApiError(
      'API_NOT_CONFIGURED',
      'This app is not pointed at its API, it is reaching the website instead. ' +
        'Set VITE_API_URL to the API address ending in /api, then redeploy.',
      response.status,
    )
  }

  const payload: unknown = await response.json().catch(() => null)

  if (!response.ok) {
    const envelope = (payload ?? {}) as { code?: string; message?: string; detail?: Record<string, unknown> }

    // An expired token is not an error the user can act on, drop it so the app
    // falls back to a signed-out state rather than looping on 401s.
    if (response.status === 401) token.clear()

    // Selling was paused while this person was on the page. Tell the licence state
    // straight away so the page changes now, not at the next five minute check.
    if (envelope.code === 'SERVICE_PAUSED' && typeof window !== 'undefined') {
      window.dispatchEvent(new Event('license:refresh'))
    }

    throw new ApiError(
      envelope.code ?? 'INTERNAL',
      envelope.message ?? 'Something went wrong. Please try again.',
      response.status,
      envelope.detail,
    )
  }

  return payload as T
}

// ─── Shapes the API returns ─────────────────────────────────────────────────

/**
 * One hat this person can wear.
 *
 * A profile is a separate account that happens to belong to the same human, the
 * platform owner selling as an agent needs a real agent account, because an agent
 * owns a balance and a referral code that must never mix with the platform's own
 * margin. They share an email; only one of them has a password.
 */
export interface Profile {
  id: string
  role: Role
  status: UserStatus
  referralCode: string
}

export interface AuthResult {
  accessToken: string
  user: Session
  balance: number
  /**
   * Every hat this person has. One entry means no switcher is shown.
   *
   * Optional because an API older than this client does not send it, and a client
   * deployed ahead of its server has to survive that rather than white-screen.
   */
  profiles?: Profile[]
}

export interface CatalogueSnapshot {
  products: Product[]
  pricingAgents: PricingAgent[]
  /**
   * Who holds the supplier margin. Null on a fresh deployment, before the
   * superadmin has created an admin, the shop still has to render so they can.
   */
  admin: { userId: string; name: string } | null
  settings: {
    /** The referrer's share of James's margin, as a whole percentage. */
    simulateFailure?: boolean
    /**
     * What Paystack keeps on a Mobile Money payment, in basis points.
     *
     * Sent to everyone (it is a rate, not a secret) so the browser can preview
     * a price exactly as the server will actually charge it. Used wherever a
     * price is derived from a markup locally: an agent's own default markup, in
     * particular, is computed here rather than looked up.
     */
    paystackFeeBp: number
    /**
     * The admin's WhatsApp channel invite, for agents to join.
     *
     * Absent (not just null) for a customer or guest session, an agent-only
     * page reading it optionally is a much smaller risk than reading `null` and
     * mistaking that for "sent, but empty."
     */
    whatsappChannelUrl?: string | null
    /**
     * Paystack's flat fee on a Mobile Money payout, in pesewas, charged to the
     * agent at approval, not the business. Absent for the same reason
     * `whatsappChannelUrl` is, a customer or guest session has no withdrawal
     * to be warned about.
     */
    payoutTransferFee?: number
    /**
     * The wildcard root a free subdomain is composed against, e.g.
     * "jkbkdatahub.com". Absent for the same reason `whatsappChannelUrl` is;
     * null (present but empty) means subdomains aren't set up on this
     * server yet, an agent's own BYO domain still works either way.
     */
    domainSubdomainRoot?: string | null
    /**
     * A warning banner for the whole site. Sent to every role, guests
     * included, unlike the WhatsApp link above, this is exactly the
     * audience it's for. Null means nothing is set, so no banner shows.
     */
    siteNotice: string | null
  }
}

export interface RevenueDay {
  day: string
  date: string
  revenue: number
  orders: number
  platformMargin: number
}

export interface AgentEarningsDay {
  day: string
  date: string
  revenue: number
  own: number
  downline: number
}

export interface AdminOverview {
  windowDays: number
  orders: number
  revenue: number
  /** Pesewas Paystack kept over the window. */
  paymentFees: number
  failedOrders: number
  successRate: number
  averageOrderValue: number
  activeAgents: number
  customers: number
  pendingWithdrawals: { count: number; amount: number }
  unclaimedCredits: { count: number; amount: number }
  revenueTrend: { thisWeek: number; lastWeek: number }
  /** All-time, see AdminService.overview for why. */
  refundRate: number
  checkoutFunnel: { started: number; completed: number; failed: number }
  goingQuietAgents: { name: string; referralCode: string; lastSaleAt: string }[]
}

/**
 * The signed-in user's own headline numbers, aggregated server-side.
 *
 * Deliberately not derived in the browser from the orders list: that list is
 * capped, so any total summed from it undercounts once an agent passes the cap.
 */
export interface MySummary {
  role: Role
  /** Agents. Net of reversals, so a refunded sale is not still counted. */
  earnedToday?: number
  earnedAllTime?: number
  /** Customers. */
  spentToday?: number
  spentAllTime?: number
  ordersToday: number
  ordersCompleted: number
  ordersTotal: number
  activeSubAgents: number
  /** Agents only, this 7-day window vs the one before it. */
  earnedTrend?: { thisWeek: number; lastWeek: number }
}

/**
 * `Reports.tsx`'s date-range summary, aggregated server-side over the actual
 * `from`/`to` window, same "don't derive it from the capped client list"
 * reasoning as `MySummary` above, just for a chosen range instead of a fixed one.
 */
export interface MyReportSummary {
  revenue: number
  completedCount: number
  failedCount: number
  /** Zero for a customer, there is no margin on their own spend. */
  profit: number
  byCategory: { category: string; revenue: number; orders: number }[]
}

/** One row of `Pricing.tsx`'s per-product sales feedback, last 30 days, this agent's own sales only. */
export interface ProductPerformance {
  productId: string
  ordersCount: number
  revenue: number
}

/** One row of `Reports.tsx`'s "Top customers" table, ranked by `totalSpend` within the chosen range. */
export interface TopCustomer {
  buyerPhone: string
  buyer: string
  ordersCount: number
  totalSpend: number
  lastOrderAt: string
}

export interface NeedsAttentionOrder {
  id: string
  reference: string
  providerReference: string | null
  productName: string
  recipient: string
  salePrice: number
  paidWith: string
  createdAt: string
  reason: string
  /**
   * True when this order is already settled but flagged, a later signal
   * disagreed with the outcome it was already given. False for the ordinary
   * "still stuck, needs a delivered/rejected decision" case.
   */
  conflict: boolean
  /** Which actual supplier this order is stuck at or was flagged against. */
  provider: SupplierCode
}

/**
 * A withdrawal or refund stuck on `otp`/`unknown`, Paystack transfer states
 * that never resolve themselves. See `SolvencyService.stuckTransfers`.
 */
export interface StuckTransfer {
  type: 'withdrawal' | 'refund'
  id: string
  reference: string
  who: string
  phone: string
  /** Pesewas. */
  amount: number
  /** `sent_after_return`: Paystack says it went out after it was closed, a possible double payment. */
  transferStatus: 'otp' | 'unknown' | 'sent_after_return'
  note: string | null
  decidedAt: string | null
}

/** What asking Paystack about a transfer found. */
export interface TransferCheck {
  outcome: 'settled' | 'in_progress' | 'not_found' | 'unreachable'
  status?: string
  message?: string
  /** The row as it now stands, for a payout. */
  withdrawal?: WithdrawalRequest
}

/** Where the provider float sits against the thresholds. */
/** One thing waiting on a person, see backend `AdminInboxService`. */
/** One phone number that has placed an order, delivered or not. */
export interface BuyerNumber {
  number: string
  /** The network of its most recent order. */
  network: Network | null
  networks: Network[]
  /** Orders delivered. */
  delivered: number
  /** Orders tried but not delivered: never paid, abandoned or failed. */
  tried: number
  /** Pesewas, on delivered orders. */
  spent: number
  firstOrderAt: string
  lastOrderAt: string
}

/** One provider's answer about one number, see `api.checkNumber`. */
export interface NumberCheckResult {
  phone: string
  network: Network
  results: { provider: SupplierCode; status: 'approved' | 'not_approved' | 'unknown'; detail: string }[]
  /** Put on the approvals list by this check. */
  added: boolean
  /** Orders that were waiting on this number and are now on their way. */
  released: number
}

export interface InboxItem {
  id: string
  /** 1 now, 2 today, 3 when you can. */
  urgency: 1 | 2 | 3
  title: string
  detail: string
  amount: number | null
  link: string
  action: string
}

/** One step in an order's history, see backend `OrderTimelineService`. */
export interface TimelineEvent {
  at: string
  kind: 'money' | 'provider' | 'person' | 'system'
  title: string
  detail: string | null
  who: string | null
}

export interface MyOrdersPage {
  rows: Order[]
  total: number
  page: number
  pageSize: number
  /** Across everything this user can see, not just this page or search. */
  summary: { all: number; completed: number; processing: number; failed: number; unpaid: number; earned: number }
}

export interface BalanceBooksPlan {
  paystack: { expected: number; inTransit: number; actual: number; capitalRepaid: number; adjustment: number }
  floats: { provider: SupplierCode; label: string; expected: number; actual: number; capitalRepaid: number; adjustment: number }[]
  at: string
  saved: boolean
}

export type TreasuryPurpose = 'provider_refill' | 'owner_drawing' | 'advance_repayment'
export type TopupSource = 'unclassified' | 'settlement_momo' | 'own_money' | 'not_topup'

export interface TreasuryDestination {
  id: string
  label: string
  phone: string
  network: 'MTN' | 'Telecel' | 'AirtelTigo'
  active: boolean
  createdAt: string
}

export interface TreasuryOverview {
  /** Business account on and a Paystack key present, transfers can actually go. */
  enabled: boolean
  minTransfer: number
  fee: number
  /** Paystack's own live figure, null when it could not be read. */
  liveBalance: number | null
  /** What the live balance should hold: `heldByRecords` less `inTransit`. */
  expectedLiveBalance: number | null
  /** Each provider's last reported float, summed. */
  floatsHeld: number
  /** Everything the business should hold in Paystack, by its own records. */
  heldByRecords: number | null
  /** Paid by customers since the last settlement, not in the balance yet. */
  inTransit: number | null
  lastSettlementAt: string | null
  flows: { collected: number; transferred: number; reimbursed: number; advancesRepaid: number; ownerMoney: number; held: number }
  heldFor: { owedToOthers: number; owedToFloats: number; free: number; unrepaidAdvances: number }
  /** Same figure as Finance and All orders. */
  freeToSpend: number
  /** `freeToSpend` less float refills and repayments still in flight, what the limits use. */
  spendableNow: number
  inFlight: number
  liabilities: number
  ownerDrawingMax: number
  /** Refunds paid by hand and not repaid yet, repaid in one transfer of exactly `total`. */
  advancesToRepay: { total: number; count: number }
  refillMax: Record<SupplierCode, number>
  owedToProvider: Record<SupplierCode, number>
  destinations: TreasuryDestination[]
  transfers: {
    id: string
    reference: string
    /** Paystack's own code (`TRF_…`), what their dashboard search finds. */
    transferCode: string | null
    purpose: TreasuryPurpose
    provider: SupplierCode | null
    amount: number
    fee: number
    destination: { label: string; phone: string; network: string }
    note: string | null
    status: 'sending' | 'pending' | 'success' | 'failed' | 'reversed' | 'otp' | 'unknown'
    statusNote: string | null
    createdAt: string
    paidAt: string | null
    /** Float refills only: when someone confirmed it reached the float. Null while in transit. */
    landedAt: string | null
  }[]
  /** Float refills Paystack has sent that nobody has confirmed reached the float, oldest first. */
  /** Optional only so a page served before the backend restarts still renders. */
  refillsAwaitingArrival?: {
    id: string
    reference: string
    provider: SupplierCode | null
    amount: number
    destination: { label: string; phone: string; network: string }
    paidAt: string | null
  }[]
  topups: {
    id: string
    amount: number
    reason: string | null
    source: TopupSource
    occurredAt: string
    classifiedAt: string | null
  }[]
}

export type FloatLevel = 'ok' | 'watch' | 'risk'

/**
 * What is left in the DataHub float, as of the last order.
 *
 * `observation` is null until a purchase has reported it: DataHub publishes no
 * balance endpoint, so the figure only ever arrives in the reply to an order.
 * Any screen showing it has to show `observedAt` too, or it implies a live
 * number nobody can actually have.
 */
/** One `capital_in` top-up that might have been mislabeled as personal capital. */
export interface CapitalNeedingReview {
  id: string
  /** Only a `capital_in` can be reclassified; either kind can be reversed. */
  kind: 'capital_in' | 'capital_in_reimbursement'
  /** Pesewas. */
  amount: number
  description: string
  occurredAt: string
  /**
   * If this top-up was reclassified into a reimbursement, and that
   * reimbursement hasn't itself been reversed, the resulting entry.
   * Reversing this (its own `id`), not the parent, is what actually clears
   * the amount, the parent already contributes nothing the moment it's
   * reclassified. Null for a plain top-up nobody's touched, or a
   * reimbursement logged directly with no parent to anchor on.
   */
  reimbursedAs: { id: string; amount: number; description: string; occurredAt: string } | null
}

export interface SupplierFloat {
  observation: {
    /** Pesewas. */
    balance: number
    observedAt: string
    orderRef: string | null
    level: FloatLevel
    /** What actually decided `level`, the lower of `balance` and tracked capital. Equal to `balance` unless tracked capital is more pessimistic. */
    reference: number
  } | null
  /** Pesewas. Zero means the alert is switched off. */
  watchAt: number
  riskAt: number
  /** James's own capital moved into and out of the float, self-reported. */
  capital: {
    /** Pesewas. `ownCapital + reimbursed`, what "Should hold" actually needs. */
    totalIn: number
    /** Pesewas actually put in from outside the business, new capital. */
    ownCapital: number
    /** Pesewas that were already the business's own money, moved from Paystack to settle this provider's charge, not new capital. */
    reimbursed: number
    totalOut: number
    net: number
    /** Pesewas this provider has charged for bundles that no reimbursement has covered yet. */
    owedToProvider: number
    /** Pesewas reimbursed beyond what bundles have actually cost, extra float capital, not withdrawable profit. */
    overReimbursed: number
    since: string | null
  }
  /** Whether the float holds what the logged capital and known spending say it should. Null until there's enough to check. */
  reconciliation: {
    /** Pesewas. */
    expected: number
    observed: number
    shortfall: number
    flagged: boolean
    /** The live reading predates the last logged move, so it can't confirm it yet, only the next order can. */
    pending: boolean
  } | null
}

/**
 * One manual refund sent from someone's own pocket because Paystack refused
 * the transfer, not yet taken back out of the business. This is Paystack
 * money, not the DataHub float, it lives with the refund queue that created
 * it, on the Refunds page, not the Float panel.
 */
export interface ManualRefundAdvance {
  orderRef: string
  /** Pesewas. */
  amount: number
  description: string
  occurredAt: string
}

export interface ManualPayoutAdvance {
  withdrawalId: string
  /** Pesewas. */
  amount: number
  description: string
  occurredAt: string
}

export interface PlatformSettings {
  simulateFailure: boolean
  registrationOpen: boolean
  /** Whether a new agent can start selling without being approved first. */
  agentsAutoApprove: boolean
  /** Provider float thresholds, in pesewas. Zero switches the alert off. */
  floatWatchAt: number
  floatRiskAt: number
  /** What Paystack keeps on a Mobile Money payment, in basis points. */
  paystackFeeBp: number
  /**
   * Whether this is a real, live, upgraded Paystack business account. Off by
   * default, and drives two things at once: whether the background check
   * ever calls Paystack's live balance to watch for a mismatch (never
   * changes what "Should be at Paystack" means on the Reserve panel, always
   * all-time from this platform's own records, only whether it's checked
   * against reality), and whether an approved withdrawal attempts a real
   * Paystack transfer at all, off, it goes straight to needing
   * `settle-manually`, a Starter account refuses every third-party transfer.
   */
  paystackBusinessAccount: boolean
  /** Paystack's flat fee on a Mobile Money payout, in pesewas, on top of the amount sent. */
  payoutTransferFee: number
  /** The smallest amount worth a manual MoMo transfer, in pesewas (FR-2.6). */
  minWithdrawal: number
  /** The admin's WhatsApp channel invite link, shown to agents. Null = not set. */
  whatsappChannelUrl: string | null
  /** A warning banner shown site-wide, agents and guests alike. Null = not set. */
  siteNotice: string | null
  /**
   * Which supplier fulfils each network, keyed `"<Network>:<Category>"`
   * (e.g. `"MTN:data"`). A missing key means DataHub GH, the only-ever
   * supplier before GMPL existed, so an empty object changes nothing.
   */
  networkProviderRouting: Record<string, SupplierCode>
}

/** One SKU in the provider's catalogue. */
/** One attempt to have a supplier deliver an order. */
export interface DispatchAttempt {
  id: string
  supplierCode: string
  recipient: string
  costPrice: number
  outcome: 'delivered' | 'rejected' | 'pending' | 'unknown'
  reason: string | null
  /** True when nothing left the building, the provider was stubbed. */
  simulated: boolean
  attempt: number
  createdAt: string
  providerReference: string | null
  providerStatus: string | null
  /** Pesewas the provider actually debited, when they said. */
  providerCharged: number | null
  /** Their reply verbatim, truncated to 2KB. */
  providerResponse: string | null
}

import type { BrandRamp } from './branding'

export interface AgentApplication {
  id: string
  name: string
  email: string
  phone: string
  referralCode: string
  /** The agent who referred them, if any, a different proposition. */
  referredBy: string | null
  appliedAt: string
}

export interface TeamMember {
  id: string
  name: string
  email: string
  role: 'admin' | 'superadmin' | 'support'
  status: string
  /** No password chosen yet, their setup link is still outstanding. */
  pendingSetup: boolean
  joinedAt: string
}

/** Which curated catalogue-tile layout to render, see `lib/tileStyles.ts`. */
export type TileStyle = 'classic' | 'bold' | 'minimal' | 'compact'
/** The "Buy" element's look, independent of `TileStyle`. */
export type TileButtonStyle = 'accent' | 'solid' | 'outline' | 'text'
/** How a bundle's network is shown, independent of `TileStyle`. */
export type TileNetworkIndicator = 'chip' | 'dot' | 'pulse'

export interface PublicBranding {
  shopName: string
  /** The colour as chosen. The ramp below may darken its 700 step for contrast. */
  brandColor: string
  /** Every Tailwind step, keyed '50' through '900'. */
  ramp: BrandRamp
  /** Used on a dark background, equal to brandColor/ramp when none was chosen. */
  brandColorDark: string
  rampDark: BrandRamp
  logoUrl: string | null
  /** True when this is an agent's own branding rather than the platform's. */
  custom: boolean
  tileStyle: TileStyle
  tileButtonStyle: TileButtonStyle
  tileNetworkIndicator: TileNetworkIndicator
}

export interface MyBranding {
  live: {
    shopName: string | null
    brandColor: string | null
    brandColorDark: string | null
    hasLogo: boolean
    tileStyle: TileStyle
    tileButtonStyle: TileButtonStyle
    tileNetworkIndicator: TileNetworkIndicator
  } | null
  pending: {
    id: string
    shopName: string | null
    brandColor: string | null
    brandColorDark: string | null
    hasLogo: boolean
    createdAt: string
  } | null
  lastDecision: { status: string; note: string | null; decidedAt: string | null } | null
}

export interface BrandingRequestRow {
  id: string
  agentName: string
  agentCode: string
  shopName: string | null
  brandColor: string | null
  brandColorDark: string | null
  logoUrl: string | null
  status: 'pending' | 'approved' | 'rejected'
  note: string | null
  createdAt: string
  decidedAt: string | null
}

export type DomainMode = 'subdomain' | 'custom'
export type BillingInterval = 'monthly' | 'yearly'

export interface MyDomainStatus {
  domain: string
  mode: DomainMode
  allowed: boolean
  active: boolean
  requestedAt: string
  reviewedAt: string | null
  reason: string | null
  billingInterval: BillingInterval
  /** Pesewas, per `billingInterval`, frozen at request/last-renewal time. */
  priceAmount: number
  nextRenewalAt: string | null
  /** Set while a renewal charge has failed and this is running on borrowed time. */
  graceEndsAt: string | null
}

export interface AdminDomainRow extends MyDomainStatus {
  id: string
  userId: string
  agentName: string
  agentCode: string
}

export interface DomainPrice {
  mode: DomainMode
  interval: BillingInterval
  /** Only present for an admin/superadmin caller. */
  costAmount?: number
  priceAmount: number
}

export type FeedbackCategory = 'suggestion' | 'issue'
export type FeedbackStatus = 'open' | 'reviewed' | 'resolved'

export interface FeedbackReport {
  id: string
  category: FeedbackCategory
  message: string
  status: FeedbackStatus
  note: string | null
  createdAt: string
  decidedAt: string | null
}

export interface AdminFeedbackReport extends FeedbackReport {
  userId: string
  agentName: string
  agentCode: string
  decidedBy: string | null
  /** Admin's call that this needs the platform side, not a business decision. */
  escalated: boolean
  escalatedAt: string | null
}

export interface MyAnnouncement {
  id: string
  title: string
  message: string
  createdAt: string
  readAt: string | null
}

export type AnnouncementAudience = 'all' | 'agents' | 'admins' | 'selected'

export interface AnnouncementHistoryRow {
  id: string
  title: string
  message: string
  audience: AnnouncementAudience
  createdByName: string
  createdAt: string
  recipientCount: number
  readCount: number
}

export interface RefundRequest {
  id: string
  /** Where the refund was sent: the Mobile Money number that paid, read from Paystack. */
  payToPhone?: string | null
  /** The Mobile Money number that paid for the order, from Paystack. Where the refund goes. */
  payerPhone?: string | null
  payerNetwork?: Network | null
  /** For the "Reorder" action, see `api.reorderOrder`. */
  orderId: string
  /** The bundle it was sent as, for "Send it again" to offer the same supplier first. */
  soldThroughCode?: string | null
  /** That bundle's supplier, for marking it "(same)". */
  soldThroughProvider?: string | null
  /** Whether the order this refund is for still stands as failed. */
  orderFailed: boolean
  /** A person failed this order, so the customer may already be sorted out. */
  markedFailedByHand: boolean
  /** The failed order's own network and category, so the Reorder picker can
   * filter the catalogue to bundles that could actually fulfil it. */
  network: Network | null
  category: Category
  /**
   * Pesewas owed to an agent from this exact sale, frozen at sale time. A
   * reorder pays this same amount regardless of what the bundle costs today,
   * so it is what turns a gross margin against today's cost into what
   * actually lands, for the "Reorder" preview.
   */
  agentMargin: number
  /**
   * Pesewas this order was originally priced against. Reordering at the same
   * cost the sale already assumed is not a gain, it is this order finally
   * completing, the "Reorder" preview compares the chosen bundle's cost
   * today to this, not to zero.
   */
  originalCost: number
  /**
   * Pesewas Paystack actually kept from the original payment, already
   * spent, not something a reorder redoes or gets back. Null for a
   * wallet-paid order, whose fee (if any) was already paid once at top-up
   * time, not against this sale.
   */
  paystackFee: number | null
  /** Whether this was sold through an agent's own link. */
  soldByAgent: boolean
  /**
   * Pesewas: today's price for this same product, for an agent sale, that
   * specific agent's own current price (explicit, or their default markup,
   * priced exactly as a live checkout would); for a direct sale, the standard
   * walk-up price. A sanity check next to `amount`, not part of the
   * "Reorder" margin math. Null once the product, or the agent, is gone.
   */
  currentSellingPrice: number | null
  orderRef: string
  productName: string
  buyerName: string
  buyerPhone: string
  amount: number
  /**
   * How the money goes back.
   *
   * `transfer` sends it to the number that paid, the normal case now that
   * wallets are closed. `wallet` credits an account that predates that.
   * `claimable` is historical only: nothing ever implemented claiming.
   */
  method: 'transfer' | 'wallet' | 'claimable'
  /** Why the order failed, in the words shown to whoever decides. */
  reason: string
  status: 'pending' | 'approved' | 'rejected'
  /** Set only on a refusal: why it was refused. */
  note: string | null
  /**
   * The Mobile Money network for this refund. Set already when Paystack
   * reported it on the original payment; otherwise null until chosen at
   * approval.
   */
  momoNetwork: 'MTN' | 'Telecel' | 'AirtelTigo' | null
  /** Paystack's word: pending, success, failed, reversed, otp, manual. */
  transferStatus: string | null
  /** Why the transfer has not gone, when it has not. */
  transferNote: string | null
  createdAt: string
  decidedAt: string | null
  /** When the money was confirmed delivered. */
  paidAt: string | null
}

/**
 * What actually happened on a reorder attempt, the real answer, not the
 * preview shown before clicking. DataHub's real charge is never knowable in
 * advance, only after the purchase is actually placed.
 */
export interface ReorderOutcome {
  outcome: 'delivered' | 'rejected' | 'pending' | 'unknown' | 'needs_approval'
  reason?: string
  /** Pesewas DataHub actually charged this attempt. Null when nothing was, a clean pre-flight refusal, a timeout, or an accepted order still awaiting their webhook. */
  actualCost: number | null
  /** What this order was originally priced against, for the real number to be compared to. */
  originalCost: number
}

export interface ReservePosition {
  /**
   * Pesewas our own records say should be sitting at Paystack right now:
   * everything ever collected, net of Paystack's fee, less every payout and
   * refund transfer this platform has actually sent. Always all-time, and
   * always from this platform's own records, never Paystack's own live
   * balance; that comparison happens only in the background (when
   * `paystackBusinessAccount` is on), and a real shortfall goes to an
   * admin's inbox, not this panel.
   */
  expectedAtPaystack: number
  /**
   * Every bundle ever bought, all-time, across every supplier combined. That
   * money came out of a supplier float, not Paystack directly, but a float
   * doesn't refill itself: keeping it funded means moving Paystack money
   * across sooner or later, so this is subtracted from `freeToSpend` even
   * though it never physically left Paystack. See `spentOnBundlesByProvider`
   * for the per-supplier breakdown this sums.
   */
  spentOnBundles: number
  /** `expectedAtPaystack` less every claim already on it and everything spent on bundles, what's actually free to spend. */
  freeToSpend: number
  /** Bundle cost already charged on orders still in flight; hard limits hold it back as a worst case. */
  inFlightBookedCost: number
  liabilities: {
    agentEarnings: number
    customerMoney: number
    undeliveredOrders: number
    /** Requested, balance already debited, not yet actually sent. */
    queuedPayouts: number
    /** Owed to whoever personally covered a refund Paystack refused to send. */
    manualRefundAdvances: number
    /** Owed to whoever personally covered a payout with nowhere automatic to send it from. */
    manualPayoutAdvances: number
    /** Your own withdrawals, and fees on your treasury transfers, still on their way out. */
    treasuryInFlight: number
    total: number
  }
  /** Same total as `spentOnBundles`, split by which supplier actually charged it. */
  spentOnBundlesByProvider: Record<SupplierCode, number>
  /**
   * Each provider's float, current reading, alongside Paystack's side, not a
   * claim on `expectedAtPaystack`, just the business's other pots of money,
   * shown here so all of it is visible in one place. Null before any
   * purchase has ever reported a balance for that provider, see `FloatPanel`
   * for the full picture (thresholds, capital tracking, reconciliation).
   */
  floats: { provider: SupplierCode; floatBalance: number | null }[]
  pendingPayouts: { count: number; amount: number }
  unclaimedRefunds: { count: number; amount: number }
  /** Owed back and waiting on approval. Already counted in the liabilities. */
  pendingRefunds: { count: number; amount: number }
}

/**
 * The money behind exactly the orders matching the admin list's filter, dates
 * and search, finished sales only (see `OrdersService.adminSummary`). Adds up:
 * sales − supplier − paymentFees − agents − refunds − other = profit.
 */
export interface AdminOrdersSummary {
  settledOrders: number
  /** Matching orders still being delivered, or failed with the refund still owed. Not in the figures yet. */
  openOrders: number
  sales: number
  supplier: number
  paymentFees: number
  agents: number
  /** Refunds and Paystack's fee for sending them. */
  refunds: number
  other: number
  profit: number
}

export interface FinanceStatement {
  since: string
  revenue: number
  costs: {
    supplier: number
    paymentFees: number
    agentMargins: number
    referralBonuses: number
    refunds: number
    payoutFees: number
    agentMarginWriteoffs: number
    /** Sending fees the business paid: on refunds and on your own transfers. */
    transferFees: number
  }
  /** Includes orders still open, see `earned`. */
  profit: number
  /** Profit already booked on orders not finished yet. */
  stillOpen: number
  /** Profit from finished sales only. All-time, this is Profit earned. */
  earned: number
  settlements: { payouts: number; walletTopUps: number; ownerTopUps: number; ownerDrawings: number }
  marginRate: number | null
}

export interface ProviderApprovalStatus {
  /**
   * `'pending'` means specifically "has not been sent to this provider
   * yet". `'awaiting_provider'` means it has been sent and received, just
   * not yet decided, genuinely different: nothing left to do but wait.
   * `'not_applicable'` for GMPL on an AirtelTigo number, GMPL never sells it.
   */
  status: 'approved' | 'awaiting_provider' | 'pending' | 'not_applicable'
  /** In whichever vocabulary this provider speaks: DataHub's own (YELLO/mtn_xpress) or GMPL's (MTN/TELECEL). Null when `not_applicable`. */
  networkKey: string | null
  /**
   * Last time this number was copied to hand to DataHub, by hand. Always
   * null for GMPL — GMPL's own submission is a real API call (see
   * `submitApprovals`), never a copy-paste step. Null for DataHub too means
   * never copied, the one worth noticing, since a batch copied minutes ago
   * and a number that just showed up otherwise look identical in the list.
   * Not a claim DataHub received it, only that it was handed over.
   */
  copiedAt: string | null
  /**
   * GMPL only, the real-API counterpart to `copiedAt`: the last time this
   * number was actually registered on GMPL's own Pending MTN Approval
   * queue, not just tracked here locally. Null means it is sitting in this
   * list pending, but has never actually reached GMPL yet, the one thing
   * "Pending" alone could not tell apart from "already asked, just not yet
   * answered". Always null for DataHub, `copiedAt` is their equivalent.
   */
  recordedAt: string | null
  /**
   * GMPL only: why the last send attempt did not succeed, so a "Not sent"
   * badge can say why instead of just that it happened. Null once a send
   * actually succeeds. Always null for DataHub.
   */
  lastSendError: string | null
}

/** One phone number, consolidated across both providers: it is only truly clear once every provider that could serve its network has approved it, not just whichever one refused the sale first. */
export interface PendingApproval {
  phone: string
  network: 'MTN' | 'Telecel' | 'AirtelTigo'
  /**
   * Paid orders parked against this number, waiting to be delivered.
   *
   * Usually zero now. A sale to an unapproved number is refused before an order
   * exists, so nothing is charged and nothing is held, the demand shows up as
   * `attempts` instead. Non-zero rows are orders that predate the block, or ones
   * whose dispatch came back needing approval after payment.
   */
  ordersHeld: number
  /** Pesewas of customer money held up by it. */
  valueHeld: number
  /** How many sales this number has been refused, summed across whichever provider(s) actually turned it away. The demand signal. */
  attempts: number
  lastProduct: string | null
  /** Pesewas the last attempt was worth. */
  lastValue: number | null
  waitingSince: string
  datahub: ProviderApprovalStatus
  gmpl: ProviderApprovalStatus
}

export interface SupplierSku {
  code: string
  provider: string
  category: string
  network: Network | null
  name: string
  validity: string
  /** The last catalogue sync's word, informational for admin, not a receipt. */
  costPrice: number
  /**
   * What a real purchase of this exact SKU most recently actually cost. Null
   * until one has ever completed, in which case `costPrice` is the only
   * figure there is to go on. Prefer this wherever a decision turns on real
   * money.
   */
  realCost: number | null
  available: boolean
  updatedAt: string
  /** Our product ids fulfilled by this SKU. */
  mappedTo: string[]
  /** DataHub's network identifier, e.g. YELLO. Null when they cannot sell it. */
  networkKey: string | null
  /** Size in GB as their API wants it. Null when there is no whole-GB form. */
  capacityGb: string | null
  /** False means an order for this is refused at checkout while live. */
  autoFulfillable: boolean
}

export interface ClaimableCreditDto {
  phone: string
  amount: number
  reference: string
  createdAt: string
}

export interface PlaceOrderBody {
  productId: string
  recipient: string
  buyerPhone?: string
  buyerName?: string
  payWith: 'wallet' | 'momo'
  sellerCode?: string | null
  idempotencyKey?: string
  /** Admin only: buy past the on-sale and routing gates, see the Buy from any supplier page. */
  anySupplier?: boolean
}

// ─── Analytics: one call per date range, see `InsightsService` ──────────────

/** An exact, inclusive window, both ends YYYYMMDD integers. */
export interface AnalyticsRange {
  from: number
  to: number
}

/** A figure for the range, and the same figure for the equally long period before it. */
export interface Compared {
  value: number
  previous: number
}

export type InsightsGranularity = 'day' | 'week' | 'month'

export interface InsightsAttention {
  level: 'danger' | 'warning' | 'info'
  title: string
  detail: string
  link: string
}

export interface MoneyTotals {
  revenue: number
  supplierCost: number
  paystackFee: number
  agentMargin: number
  /** Refunds, write-offs and overpayments that hit profit, signed. */
  adjustments: number
  profit: number
}

export interface MoneyCut {
  key: string
  orders: number
  revenue: number
  profit: number
  previousProfit: number
}

export interface ProductRow {
  productId: string
  name: string
  network: string
  orders: number
  revenue: number
  profit: number
  cost: number
  marginPct: number
}

export interface SpeedStats {
  orders: number
  paidToSent: { p50: number | null; p90: number | null }
  sentToDelivered: { p50: number | null; p90: number | null }
  paidToDelivered: { p50: number | null; p90: number | null }
  within15m: number
}

export interface AgentRow {
  agentId: string
  name: string
  status: string
  orders: number
  revenue: number
  profit: number
  earnings: number
  lastSaleAt: string | null
  previousProfit: number
  previousOrders: number
}

export interface FloatState {
  provider: string
  balance: number | null
  expected: number | null
  usable: number | null
  level: string
  observedAt: string | null
  avgDailySpend: number
  daysLeft: number | null
}

/** One recommendation, see backend `analytics/decisions.ts`. */
export interface Decision {
  id: string
  kind: 'provider_switch' | 'float_runway' | 'agents_slipping' | 'thin_margin' | 'failure_cost' | 'cash_available'
  urgency: 'now' | 'this_week' | 'when_you_can'
  title: string
  evidence: string[]
  /** Roughly what acting is worth over a month, pesewas. Null when it is not a money call. */
  monthlyImpact: number | null
  action: { label: string; to: string }
  caveat?: string
}

export interface DecisionWeek {
  /** Monday, YYYY-MM-DD. */
  week: string
  sales: number
  profit: number
  ownShop: number
  agents: number
  activeAgents: number
  complete: boolean
}

export interface AnalyticsDecisions {
  at: string
  /** Last full week against the four before it. Null with under two weeks of trading. */
  pulse: {
    week: string
    sales: number
    salesChange: number | null
    profit: number
    profitChange: number | null
    agentsChange: number | null
    ownShopChange: number | null
    activeAgents: number
    activeAgentsBefore: number
  } | null
  thisWeek: DecisionWeek | null
  weeks: DecisionWeek[]
  decisions: Decision[]
  /** Every bundle sold in the last 4 weeks, for the price simulator. */
  products: {
    productId: string
    name: string
    network: string | null
    provider: string
    sold: number
    avgSale: number
    avgProfit: number
    cost: number
  }[]
}

export interface Insights {
  meta: {
    from: number
    to: number
    previousFrom: number
    previousTo: number
    granularity: InsightsGranularity
    dataAsOf: string | null
  }
  summary: {
    revenue: Compared
    profit: Compared
    marginPct: Compared
    delivered: Compared
    buyers: Compared
    avgOrderValue: Compared
    successRate: Compared
    conversion: Compared
  }
  attention: InsightsAttention[]
  money: {
    totals: MoneyTotals
    previousTotals: MoneyTotals
    series: (MoneyTotals & { bucket: number })[]
    byNetwork: MoneyCut[]
    byCategory: MoneyCut[]
    byProvider: MoneyCut[]
    byChannel: MoneyCut[]
    topProducts: ProductRow[]
    thinProducts: ProductRow[]
  }
  sales: {
    kpis: { placed: Compared; paid: Compared; buyers: Compared; avgOrderValue: Compared; conversion: Compared }
    series: { bucket: number; placed: number; paid: number; delivered: number; buyers: number; newBuyers: number }[]
    /** [weekday 0 Monday .. 6 Sunday][hour 0..23], paid orders. */
    heatmap: number[][]
    funnel: { placed: number; paid: number; delivered: number; failedAfterPay: number; neverPaid: number }
    buyers: { total: number; new: number; returning: number; boughtTwiceOrMore: number }
    networkShare: { key: string; orders: number }[]
  }
  operations: {
    kpis: { successRate: Compared; medianMinutes: Compared; failedAfterPay: Compared }
    overall: SpeedStats
    byProvider: ({ provider: string; delivered: number; failed: number; rate: number; previousRate: number; speed: SpeedStats; retried: number })[]
    providers: string[]
    /** Keys `${provider}:rate` (percent) and `${provider}:minutes` (median paid to delivered), null when no orders. */
    series: ({ bucket: number } & Record<string, number | null>)[]
    failureReasons: { reason: string; count: number; amount: number }[]
    refunds: {
      count: number
      amount: number
      medianHoursToSettle: number | null
      waitingNow: { count: number; amount: number; oldestHours: number }
    }
    inFlight: { count: number; value: number; over60m: number; oldestMinutes: number }
    blockedNumbers: {
      stillBlocked: number
      stillBlockedValue: number
      newInRange: number
      resolvedInRange: number
      medianHoursToResolve: number | null
    }
  }
  agents: {
    kpis: { activeAgents: Compared; profitShare: Compared; agentEarnings: Compared; newAgents: Compared }
    leaderboard: AgentRow[]
    quiet: AgentRow[]
    series: { bucket: number; activeAgents: number; agentOrders: number; directOrders: number }[]
    payouts: {
      requested: { count: number; amount: number }
      paid: { count: number; amount: number; fees: number }
      medianHoursToPay: number | null
      waitingNow: { count: number; amount: number; oldestHours: number }
    }
    applications: { applied: number; approved: number; rejected: number; pendingNow: number; medianHoursToDecide: number | null }
  }
  cash: {
    /** Profit earned (all time) to free to spend now, see InsightsService.cash. */
    bridge: {
      earnedProfit: number
      ownerTopUps: number
      /** Landed or still on their way out. */
      ownerDrawings: number
      /** Paystack's fees on your own transfers still on their way out (landed ones are already in profit). */
      treasuryFees: number
      profitInFloats: number
      other: number
      freeToSpend: number
    }
    now: {
      expectedAtPaystack: number
      spentOnBundles: number
      freeToSpend: number
      liabilities: {
        agentEarnings: number
        customerMoney: number
        undeliveredOrders: number
        queuedPayouts: number
        manualRefundAdvances: number
        treasuryInFlight: number
        manualPayoutAdvances: number
        total: number
      }
      pendingRefunds: { count: number; amount: number }
      pendingPayouts: { count: number; amount: number }
    }
    history: { date: number; freeToSpend: number; liabilities: number; expectedAtPaystack: number; spentOnBundles: number }[]
    floats: FloatState[]
    floatHistory: { date: number; provider: string; balance: number; expected: number | null }[]
  }
}

// ─── Endpoints ──────────────────────────────────────────────────────────────

export const api = {
  health: () =>
    request<{
      status: string
      database: string
      providers: { datahub: string; gmpl: string; netpulse?: string; paystack: string }
    }>('/health', { auth: false }),

  /** Which server build is live and the last database update applied, see `HealthController.version`. */
  serverVersion: () =>
    request<{
      builtAt: string | null
      startedAt: string
      commit: string | null
      latestMigration: { name: string; appliedAt: string } | null
    }>('/health/version', { auth: false }),

  // Auth
  login: (email: string, password: string) =>
    request<AuthResult>('/auth/login', { method: 'POST', body: { email, password }, auth: false }),

  register: (body: {
    name: string
    phone: string
    email: string
    password: string
    accountType: 'customer' | 'agent'
    referralCode?: string
  }) => request<AuthResult>('/auth/register', { method: 'POST', body, auth: false }),

  me: () => request<{ user: Session; balance: number; profiles?: Profile[] }>('/auth/me'),

  // Catalogue, one call for products, the referral chain and platform switches.
  catalogue: () => request<CatalogueSnapshot>('/catalogue', { auth: true }),

  seller: (code: string) =>
    request<{ seller: { name: string; referralCode: string } | null }>(
      `/sellers/${encodeURIComponent(code)}`,
      { auth: false },
    ),

  /** Maps a visitor's Host header to an agent's referral code, for a custom domain. */
  resolveDomain: (host: string) =>
    request<{ code: string | null }>(`/domains/resolve?host=${encodeURIComponent(host)}`, {
      auth: false,
    }),

  // Custom domains, an agent's own request, and its status
  myDomain: () => request<MyDomainStatus | null>('/domains/mine'),

  /** Agent-facing, never carries `costAmount`. */
  domainPricing: () => request<DomainPrice[]>('/domains/pricing'),

  requestDomain: (input: { mode: DomainMode; label?: string; domain?: string; billingInterval: BillingInterval }) =>
    request<MyDomainStatus>('/domains/request', { method: 'POST', body: input }),

  removeDomain: () => request<void>('/domains/mine', { method: 'DELETE' }),

  /** Retry this cycle's charge from balance, usable in grace or once already deactivated. */
  payDomainByBalance: () => request<{ ok: boolean }>('/domains/mine/renew/pay-balance', { method: 'POST' }),

  /** Starts a live Paystack charge for the same, returns where to send the agent to pay. */
  startDomainPaystackPayment: () =>
    request<{ authorizationUrl: string; reference: string }>('/domains/mine/renew/pay-paystack', {
      method: 'POST',
    }),

  confirmDomainPaystackPayment: (reference: string) =>
    request<{ ok: boolean; status?: 'paid' | 'pending' | 'failed' }>(
      `/domains/mine/renew/pay-paystack/confirm?reference=${encodeURIComponent(reference)}`,
    ),

  // Custom domains, superadmin review queue
  adminDomains: (pending: boolean) =>
    request<AdminDomainRow[]>(`/admin/domains?pending=${pending}`),

  reviewDomain: (id: string, body: { allowed?: boolean; active?: boolean; reason?: string }) =>
    request<AdminDomainRow>(`/admin/domains/${encodeURIComponent(id)}`, { method: 'PATCH', body }),

  adminDomainsPendingCount: () =>
    request<{ count: number }>('/admin/domains/pending-count').then((r) => r.count),

  // Domain pricing, admin sees costAmount too (needed to know the floor on price)
  adminDomainPricing: () => request<DomainPrice[]>('/admin/domain-pricing'),

  setDomainCost: (mode: DomainMode, interval: BillingInterval, amount: number) =>
    request<DomainPrice[]>('/admin/domain-pricing/cost', { method: 'PATCH', body: { mode, interval, amount } }),

  setDomainPrice: (mode: DomainMode, interval: BillingInterval, amount: number) =>
    request<DomainPrice[]>('/admin/domain-pricing/price', { method: 'PATCH', body: { mode, interval, amount } }),

  // Feedback: an agent's own suggestions/issue reports, sent in from inside the app
  submitFeedback: (category: FeedbackCategory, message: string) =>
    request<FeedbackReport>('/feedback', { method: 'POST', body: { category, message } }),

  myFeedback: () => request<FeedbackReport[]>('/feedback/mine'),

  /**
   * A client's problem report, emailed to the support inbox. Public, guests
   * use it, but a signed-in caller's token still goes along so the email can
   * say whose account it is.
   */
  reportIssue: (input: {
    kind: IssueKind
    name: string
    phone: string
    email?: string
    reference?: string
    message: string
    shop?: string
    website?: string
  }) => request<{ sent: true }>('/support/report', { method: 'POST', body: input }),

  /** Admins: whether the caller is taking support reports, and who is on duty. */
  supportDuty: () => request<{ onDuty: boolean; team: { name: string }[] }>('/support/duty'),
  setSupportDuty: (onDuty: boolean) =>
    request<{ onDuty: boolean; team: { name: string }[] }>('/support/duty', { method: 'PUT', body: { onDuty } }),

  // Subscription: whether selling is paused (public), and the admin's full picture
  licenseStatus: () => request<PublicLicenseStatus>('/license/status', { auth: false }),
  licenseAdmin: () => request<AdminLicenseStatus>('/license/admin'),
  licenseCheck: () => request<AdminLicenseStatus>('/license/check', { method: 'POST' }),

  // Feedback: admin/superadmin's shared queue
  adminFeedback: (filters: { status?: FeedbackStatus; category?: FeedbackCategory; escalated?: boolean } = {}) => {
    const params = new URLSearchParams()
    if (filters.status) params.set('status', filters.status)
    if (filters.category) params.set('category', filters.category)
    if (filters.escalated) params.set('escalated', 'true')
    const query = params.toString()
    return request<AdminFeedbackReport[]>(`/admin/feedback${query ? `?${query}` : ''}`)
  },

  adminFeedbackOpenCount: () =>
    request<{ count: number }>('/admin/feedback/open-count').then((r) => r.count),

  /** One item by id, what an escalation email's "Open this ticket" link resolves via `?item=`. */
  adminFeedbackItem: (id: string) => request<AdminFeedbackReport>(`/admin/feedback/${encodeURIComponent(id)}`),

  decideFeedback: (id: string, status: FeedbackStatus, note?: string) =>
    request<AdminFeedbackReport>(`/admin/feedback/${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: { status, note },
    }),

  /** Admin-only, see `FeedbackService.escalate`'s own doc comment. */
  escalateFeedback: (id: string) =>
    request<AdminFeedbackReport>(`/admin/feedback/${encodeURIComponent(id)}/escalate`, { method: 'POST' }),

  // Announcements: admin/superadmin composing and sending
  announcementRecipients: () =>
    request<{ id: string; name: string; referralCode: string; role: 'agent' | 'admin' }[]>('/announcements/recipients'),

  sendAnnouncement: (title: string, message: string, audience: AnnouncementAudience, agentIds?: string[]) =>
    request<AnnouncementHistoryRow>('/announcements', { method: 'POST', body: { title, message, audience, agentIds } }),

  announcementHistory: () => request<AnnouncementHistoryRow[]>('/announcements/history'),

  // Announcements: an agent's own inbox
  myAnnouncements: () => request<MyAnnouncement[]>('/announcements/mine'),

  announcementUnreadCount: () =>
    request<{ count: number }>('/announcements/unread-count').then((r) => r.count),

  markAnnouncementRead: (id: string) =>
    request<void>(`/announcements/${encodeURIComponent(id)}/read`, { method: 'POST' }),

  // Orders
  /**
   * Place an order.
   *
   * With Paystack collecting the money the reply carries `paymentUrl` and the
   * order is `awaiting_payment`, the caller must send the customer there, not
   * show them a receipt.
   */
  placeOrder: (body: PlaceOrderBody) =>
    request<Order & { paymentUrl?: string }>('/orders', { method: 'POST', body }),

  /**
   * Ask the server to check a payment with Paystack.
   *
   * Sends only a reference, which the browser already knows. Everything is
   * decided from a server-to-Paystack call, because the page coming back from a
   * payment is the one party with a motive to claim it succeeded.
   */
  confirmPayment: (reference: string) =>
    request<{ status: 'paid' | 'pending' | 'failed' }>('/payments/confirm', {
      method: 'POST',
      body: { reference },
      auth: false,
    }),

  /**
   * Ask the provider whether they will deliver to this number, before paying.
   * `checked: false` means the question did not apply, simulated fulfilment, or
   * a network their check does not cover.
   */
  verifyRecipient: (productId: string, recipient: string) =>
    request<{ checked: boolean; verified: boolean; message: string; retry?: boolean }>('/orders/verify-recipient', {
      method: 'POST',
      body: { productId, recipient },
      auth: false,
    }),

  /**
   * Is this number on the network this bundle is for? Only `mismatch` should
   * stop a buyer: `unknown` covers every case where the lookup could not say
   * (out of credit, down, unsure), and the sale carries on.
   */
  checkNetwork: (productId: string, recipient: string) =>
    request<
      | { status: 'unknown' }
      | { status: 'match'; network: Network }
      | { status: 'mismatch'; network: Network; expected: Network }
    >('/orders/check-network', { method: 'POST', body: { productId, recipient }, auth: false }),

  /** The caller's most recent orders; `limit` defaults to the server's 100. */
  orders: (limit?: number) => request<Order[]>(limit ? `/orders?limit=${limit}` : '/orders'),
  /** The signed-in user's own orders, one page at a time. */
  myOrders: (params: { view?: string; q?: string; page: number; pageSize: number; from?: string; to?: string }) => {
    const search = new URLSearchParams({ page: String(params.page), pageSize: String(params.pageSize) })
    if (params.view) search.set('view', params.view)
    if (params.q) search.set('q', params.q)
    if (params.from) search.set('from', params.from)
    if (params.to) search.set('to', params.to)
    return request<MyOrdersPage>(`/orders/mine?${search.toString()}`)
  },

  order: (id: string) => request<Order>(`/orders/${id}`),

  /**
   * The admin orders table's real query, server-side filtering, date range
   * and pagination, rather than `orders()`'s 500-row cap filtered in the
   * browser. `from`/`to` are `YYYY-MM-DD`; `to` is treated as inclusive of
   * that whole day on the server.
   */
  adminOrders: (params: {
    status?: OrderStatus
    from?: string
    to?: string
    q?: string
    /** Open orders whose latest dispatch attempt never got a reply. Overrides `status`. */
    unresolvedOnly?: boolean
    page?: number
    pageSize?: number
  }) => {
    const search = new URLSearchParams()
    if (params.status) search.set('status', params.status)
    if (params.from) search.set('from', params.from)
    if (params.to) search.set('to', params.to)
    if (params.q) search.set('q', params.q)
    if (params.unresolvedOnly) search.set('unresolvedOnly', 'true')
    if (params.page) search.set('page', String(params.page))
    if (params.pageSize) search.set('pageSize', String(params.pageSize))
    return request<{ rows: Order[]; total: number; page: number; pageSize: number; summary: AdminOrdersSummary }>(
      `/admin/orders?${search.toString()}`,
    )
  },

  /**
   * What we asked the provider for this order and what it answered. Admin only.
   *
   * The order itself only carries `status`, which flattens every way a delivery
   * can go wrong into the single word "failed". This is where the difference
   * lives: an empty float, an unapproved recipient, a withdrawn bundle.
   */
  orderDispatches: (id: string) => request<DispatchAttempt[]>(`/orders/${id}/dispatches`),

  /**
   * Settle a stuck order by hand, for the rare case the delivery partner's
   * own status never reaches a word the reconciler recognises as final, even
   * though the real outcome (delivered or not) is already known.
   */
  resolveOrder: (id: string, outcome: 'delivered' | 'rejected', note: string, alreadyRefunded = false) =>
    request<void>(`/orders/${id}/resolve`, { method: 'POST', body: { outcome, note, alreadyRefunded } }),

  /**
   * Ask DataHub about a stuck order right now, see
   * `ReconcilerService.checkOrderByAdmin`, instead of waiting on the
   * reconciler's own ten-minute clock.
   */
  /**
   * Ask the provider about one order now. An open order settles if it has an
   * answer; a delivered or failed one is checked again, and flagged if the
   * provider now says otherwise (`conflict`). `message` says what was found.
   */
  checkOrderNow: (id: string) =>
    request<{ settled: boolean; providerStatus?: string | null; conflict?: boolean; changed?: boolean; message?: string }>(
      `/orders/${id}/check-now`,
      { method: 'POST' },
    ),
  /** The reference from the delivery partner's own dashboard, see `ReconcilerService.attachProviderReference`. */
  addProviderReference: (
    id: string,
    body: { reference: string; reorderedByHand: boolean; provider?: SupplierCode; note?: string },
  ) =>
    request<{ settled: boolean; checked: boolean; corrected: boolean; providerStatus: string | null; message: string }>(`/orders/${id}/provider-reference`, { method: 'POST', body }),

  /**
   * Retry dispatch by hand, only valid when the last attempt timed out
   * before the delivery partner ever answered (no reference exists for the
   * automatic check to use). `note` is the record of what was checked before
   * retrying, see `FulfilmentService.retryDispatch`.
   */
  retryDispatch: (id: string, note: string) =>
    request<void>(`/orders/${id}/retry-dispatch`, { method: 'POST', body: { note } }),

  /**
   * Reorder a failed order whose refund has not been paid yet, see
   * `FulfilmentService.reorder`. `supplierCode` is chosen from the live
   * catalogue (`api.supplierCatalogue`), not assumed from the order's own
   * frozen mapping. Cancels the pending refund automatically if this
   * delivers; otherwise the refund is untouched and still owed.
   *
   * Returns what actually happened, not a preview, DataHub's real charge is
   * only ever known after the purchase is placed, never before.
   */
  reorderOrder: (id: string, note: string, supplierCode: string, confirmMarkedFailed = false) =>
    request<ReorderOutcome>(`/orders/${id}/reorder`, { method: 'POST', body: { note, supplierCode, confirmMarkedFailed } }),

  /**
   * Clear a flagged conflict once a human has actually checked what happened,
   * see ReconcilerService.acknowledgeConflict. Never resolves any money by
   * itself; it only closes out the flag.
   */
  acknowledgeOrderConflict: (id: string, note: string) =>
    request<void>(`/orders/${id}/acknowledge-conflict`, { method: 'POST', body: { note } }),

  /**
   * Superadmin only: reverse a mistaken completed/failed outcome.
   * Flips the order to the opposite terminal state and corrects all
   * ledger entries, agent credits and refund requests in one step.
   */
  reverseOrderOutcome: (id: string, note: string, expectedStatus: 'completed' | 'failed') =>
    request<void>(`/orders/${id}/reverse-outcome`, { method: 'POST', body: { note, expectedStatus } }),

  /** The Paystack balance as a treasury, see backend `TreasuryService`. */
  treasury: () => request<TreasuryOverview>('/admin/treasury'),
  treasuryWithdraw: (body: {
    purpose: TreasuryPurpose
    provider?: SupplierCode
    amount: number
    destinationId: string
    note?: string
  }) => request<{ id: string; status: string; statusNote: string | null }>('/admin/treasury/withdrawals', { method: 'POST', body }),
  treasuryMarkNotSent: (id: string, note: string) =>
    request<void>(`/admin/treasury/withdrawals/${id}/mark-not-sent`, { method: 'POST', body: { note } }),
  /** A float refill reached DataHub/GMPL: only now is it counted in the float. */
  treasuryConfirmRefillLanded: (id: string) =>
    request<{ landedAt: string }>(`/admin/treasury/withdrawals/${id}/landed`, { method: 'POST' }),
  treasurySyncTopups: () => request<{ found: number }>('/admin/treasury/topups/sync', { method: 'POST' }),
  treasuryClassifyTopup: (id: string, source: Exclude<TopupSource, 'unclassified'>) =>
    request<void>(`/admin/treasury/topups/${id}/classify`, { method: 'POST', body: { source } }),
  /** Superadmin only: set the records to the real balances. `preview` saves nothing. */
  treasuryBalanceBooks: (body: {
    paystackAndMomo: number
    datahub: number
    gmpl: number
    netpulse?: number
    capitalRepaid: boolean
    note: string
    preview: boolean
    readJustNow?: boolean
  }) => request<BalanceBooksPlan>('/admin/treasury/balance-books', { method: 'POST', body }),
  treasuryAddDestination:(body: { label: string; phone: string; network: 'MTN' | 'Telecel' | 'AirtelTigo' }) =>
    request<TreasuryDestination>('/admin/treasury/destinations', { method: 'POST', body }),
  treasurySetDestinationActive: (id: string, active: boolean) =>
    request<TreasuryDestination>(`/admin/treasury/destinations/${id}`, { method: 'PATCH', body: { active } }),

  /** Orders nobody can resolve automatically, see ReconcilerService.needsAttention. */
  /** Check one number with both providers now, see `ApprovalsService.checkNumber`. */
  checkNumber: (phone: string, network: Network) =>
    request<NumberCheckResult>('/admin/beneficiaries/check', { method: 'POST', body: { phone, network } }),

  /** Every number that has bought, see `AdminService.buyerNumbers`. */
  buyerNumbers: (by: 'recipient' | 'buyer', category: 'data' | 'airtime' | 'all', show: 'all' | 'bought' | 'tried') =>
    request<BuyerNumber[]>(`/admin/buyer-numbers?by=${by}&category=${category}&show=${show}`),

  needsAttentionOrders: () => request<NeedsAttentionOrder[]>('/admin/orders/needs-attention'),

  /**
   * Runs the reconciler's own ten-minute sweep (lost webhooks on orders
   * already `processing`) and asks DataHub whether any `awaiting_approval`
   * number has been approved since, both right now instead of waiting for
   * their own clocks.
   */
  runOrderSweep: () =>
    request<{
      orders: { checked: number; settled: number }
      approvals: { checked: number; approved: string[]; released: number; skipped?: boolean }
    }>('/admin/orders/sweep', { method: 'POST' }),

  stuckTransfers: () => request<StuckTransfer[]>('/admin/finance/stuck-transfers'),
  /** Count one visit to an admin page (the path only). */
  recordUsage: (path: string) => request<{ ok: true }>('/admin/usage', { method: 'POST', body: { path } }),
  /** This month's admin page visits, most used first. */
  adminUsage: () => request<{ path: string; visits: number }[]>('/admin/usage'),
  /** Everything waiting on a person, most urgent first. */
  today: () => request<{ items: InboxItem[]; at: string }>('/admin/today'),
  /** One order's whole history. */
  orderTimeline: (id: string) => request<TimelineEvent[]>(`/admin/orders/${id}/timeline`),
  checkTransfer: (type: StuckTransfer['type'], id: string) =>
    request<TransferCheck>(`/payments/transfers/${type}/${id}/check`, { method: 'POST' }),
  reviewTransfer: (type: StuckTransfer['type'], id: string, note: string) =>
    request<void>(`/payments/transfers/${type}/${id}/review`, { method: 'POST', body: { note } }),
  treasuryCheck: (id: string) => request<TransferCheck>(`/admin/treasury/withdrawals/${id}/check`, { method: 'POST' }),

  trackOrder: (reference: string, phone: string) =>
    request<Order>('/orders/track', { method: 'POST', body: { reference, phone }, auth: false }),

  credits: (phone: string) =>
    request<ClaimableCreditDto[]>(`/orders/credits?phone=${encodeURIComponent(phone)}`, {
      auth: false,
    }),

  // Wallet (customers)
  wallet: () => request<{ balance: number; transactions: Transaction[] }>('/wallet'),

  topUp: (amount: number, network: Network) =>
    request<{ balance: number; transaction: Transaction }>('/wallet/topup', {
      method: 'POST',
      body: { amount, network },
    }),

  // Agents
  earnings: () => request<{ balance: number; earnings: Earning[] }>('/agents/me/earnings'),

  agentPrices: () => request<AgentPrice[]>('/agents/me/prices'),

  /** How each product actually sold, last 30 days, this agent's own sales only. */
  productPerformance: () => request<ProductPerformance[]>('/agents/me/product-performance'),

  setAgentPrice: (productId: string, resalePrice: number) =>
    request<{ productId: string; resalePrice: number }>(
      `/agents/me/prices/${encodeURIComponent(productId)}`,
      { method: 'PUT', body: { resalePrice } },
    ),

  clearAgentPrice: (productId: string) =>
    request<{ productId: string }>(`/agents/me/prices/${encodeURIComponent(productId)}`, {
      method: 'DELETE',
    }),

  downline: () => request<SubAgent[]>('/agents/me/downline'),

  myEarningsByDay: (days = 7) => request<AgentEarningsDay[]>(`/reports/my-earnings?days=${days}`),

  mySummary: () => request<MySummary>('/reports/my-summary'),

  myReportSummary: (from: string, to: string) =>
    request<MyReportSummary>(
      `/reports/summary?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),

  myTopCustomers: (from: string, to: string) =>
    request<TopCustomer[]>(
      `/reports/top-customers?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),

  myDailyRevenue: (from: string, to: string) =>
    request<{ date: string; revenue: number }[]>(
      `/reports/daily-revenue?from=${encodeURIComponent(from)}&to=${encodeURIComponent(to)}`,
    ),

  /**
   * " Assistant ", plain-language, read-only, grounded in real account or
   * platform data. Shared across roles: the backend picks the tool set and
   * voice from the caller's own role, an agent and an admin asking the same
   * question get different, correctly-scoped answers.
   */
  askAssistant: (message: string, history: ChatTurn[]) =>
    request<{ reply: string }>('/assistant', { method: 'POST', body: { message, history } }),

  // Withdrawals
  withdrawals: () => request<WithdrawalRequest[]>('/withdrawals'),

  requestWithdrawal: (amount: number, momoNetwork: Network, momoNumber: string) =>
    request<WithdrawalRequest>('/withdrawals', {
      method: 'POST',
      body: { amount, momoNetwork, momoNumber },
    }),

  /** Take back a request of your own while it is still pending. */
  cancelWithdrawal: (id: string) =>
    request<WithdrawalRequest>(`/withdrawals/${id}/cancel`, { method: 'POST' }),

  decideWithdrawal: (id: string, status: WithdrawalStatus) =>
    request<WithdrawalRequest>(`/withdrawals/${id}`, { method: 'PATCH', body: { status } }),

  /**
   * Confirm a payout was sent by hand, for an account that cannot send
   * Paystack transfers yet, or at all. See WithdrawalsService.settleManually.
   */
  settleWithdrawalManually: (id: string, note: string, confirmCheckedPaystack?: boolean) =>
    request<WithdrawalRequest>(`/withdrawals/${id}/settle-manually`, {
      method: 'POST',
      body: { note, confirmCheckedPaystack },
    }),

  /** Back out of an approved payout that was never sent; the agent's money goes back. See WithdrawalsService.cancelApproved. */
  cancelApprovedWithdrawal: (id: string, note: string, confirmCheckedPaystack?: boolean) =>
    request<void>(`/withdrawals/${id}/cancel-approved`, {
      method: 'POST',
      body: { note, confirmCheckedPaystack },
    }),

  manualPayoutAdvances: () => request<ManualPayoutAdvance[]>('/withdrawals/manual-advances'),

  /** Whoever fronted a manual payout has taken that exact amount back out. */
  reimburseManualPayout: (withdrawalId: string) =>
    request<void>(`/withdrawals/manual-advances/${encodeURIComponent(withdrawalId)}/reimburse`, {
      method: 'POST',
    }),

  // Admin
  adminOverview: () => request<AdminOverview>('/admin/overview'),

  /**
   * What is owed against what Paystack is holding.
   *
   * The figure that decides whether supplier float can be topped up without
   * spending an agent's earnings.
   */
  /**
   * A shop's name, mark and colour. Unauthenticated: a guest shopping through an
   * agent's link has no account, and the shop still has to render for them.
   */
  branding: (seller?: string | null) =>
    request<PublicBranding>(seller ? `/branding?seller=${encodeURIComponent(seller)}` : '/branding', {
      auth: false,
    }),

  /** What the signed-in agent has live, and anything awaiting review. */
  myBranding: () => request<MyBranding>('/branding/mine'),

  /** Propose a shop name/logo. Reviewed before it goes live. */
  submitBranding: (form: FormData) =>
    request<{ id: string; status: string }>('/branding/mine', { method: 'POST', form }),

  /** Set your own shop colour. Applies at once, no review, see ShopBranding.tsx. */
  setBrandColor: (brandColor: string, brandColorDark?: string | null) =>
    request<{ brandColor: string; brandColorDark: string | null }>('/branding/mine/color', {
      method: 'PATCH',
      body: { brandColor, brandColorDark: brandColorDark || undefined },
    }),

  /** Set your own tile layout, button style and network indicator. Applies at once, no review. */
  setTileOptions: (options: {
    tileStyle: TileStyle
    tileButtonStyle: TileButtonStyle
    tileNetworkIndicator: TileNetworkIndicator
  }) =>
    request<{
      tileStyle: TileStyle
      tileButtonStyle: TileButtonStyle
      tileNetworkIndicator: TileNetworkIndicator
    }>('/branding/mine/tile-style', {
      method: 'PATCH',
      body: options,
    }),

  /** The platform owner's own branding. Applies immediately. */
  setPlatformBranding: (form: FormData) =>
    request<PublicBranding>('/admin/branding', { method: 'POST', form }),

  brandingQueue: (status: 'pending' | 'approved' | 'rejected' = 'pending') =>
    request<BrandingRequestRow[]>(`/admin/branding/requests?status=${status}`),

  approveBranding: (id: string) =>
    request<{ id: string; status: string }>(`/admin/branding/requests/${id}/approve`, {
      method: 'POST',
    }),

  rejectBranding: (id: string, note: string) =>
    request<{ id: string; status: string }>(`/admin/branding/requests/${id}/reject`, {
      method: 'POST',
      body: { note },
    }),

  // ── Platform access ──────────────────────────────────────────────────────

  /** Is this one-time setup link still good? Public, the holder is not signed in. */
  checkSetupLink: (token: string) =>
    request<{ valid: boolean; name?: string; purpose?: string }>(
      `/auth/set-password?token=${encodeURIComponent(token)}`,
      { auth: false },
    ),

  /** Spend the link and set a password. Public for the same reason. */
  setPassword: (token: string, password: string) =>
    request<{ ok: true }>('/auth/set-password', {
      method: 'POST',
      body: { token, password },
      auth: false,
    }),

  /**
   * Ask for a reset link.
   *
   * Always resolves the same way whether or not the address has an account, the
   * server will not say, and neither should the UI.
   */
  forgotPassword: (email: string) =>
    request<{ ok: true; message: string }>('/auth/forgot-password', {
      method: 'POST',
      body: { email },
      auth: false,
    }),

  /** Agents waiting to be approved. Admin only. */
  applicationQueue: () => request<AgentApplication[]>('/admin/applications'),

  approveApplication: (id: string) =>
    request<{ id: string; status: string }>(`/admin/applications/${id}/approve`, {
      method: 'POST',
    }),

  rejectApplication: (id: string, note: string) =>
    request<{ id: string; status: string }>(`/admin/applications/${id}/reject`, {
      method: 'POST',
      body: { note },
    }),

  /** Superadmin only. */
  team: () => request<TeamMember[]>('/platform/team'),

  /** Superadmin: the newest admin and superadmin writes, who made each, and whether it worked. */
  teamActions: () =>
    request<
      {
        id: string
        at: string
        actorName: string
        actorEmail: string | null
        actorRole: string
        method: string
        path: string
        body: unknown
        statusCode: number
      }[]
    >('/platform/team/actions'),

  createAdmin: (body: { name: string; email: string; phone: string; confirmExisting?: boolean }) =>
    request<{
      id: string
      email: string
      /**
       * Null when the address already had an account.
       *
       * That case is a person gaining a second profile, not a new person being
       * invited: they already have a password, and issuing a link would create a
       * second way into one identity. There is nothing to pass on.
       */
      setupLink: string | null
      /** False when mail is not configured or the send failed. */
      emailed: boolean
      emailProblem: string | null
      /** True when this added a profile to an account that already existed. */
      addedToExistingAccount: boolean
    }>('/platform/team', { method: 'POST', body }),

  resendTeamLink: (id: string) =>
    request<{
      email: string
      purpose: string
      setupLink: string
      emailed: boolean
      emailProblem: string | null
    }>(`/platform/team/${id}/link`, { method: 'POST' }),

  suspendTeamMember: (id: string) =>
    request<{ id: string; status: string }>(`/platform/team/${id}/suspend`, { method: 'POST' }),

  restoreTeamMember: (id: string) =>
    request<{ id: string; status: string }>(`/platform/team/${id}/restore`, { method: 'POST' }),

  reservePosition: () => request<ReservePosition>('/admin/finance/position'),

  /**
   * Money owed back to customers, waiting on a decision.
   *
   * Refunds are not automatic: a failed delivery records the debt and stops, so
   * approving here is the only thing that moves the money.
   */
  refundQueue: (status: 'pending' | 'approved' | 'rejected' = 'pending') =>
    request<RefundRequest[]>(`/admin/refunds?status=${status}`),

  /**
   * Approve a refund and send it.
   *
   * `momoNetwork` is needed for a Mobile Money refund whenever it is not
   * already on file, the payer has no account, so the money goes back to
   * their number, and a prefix cannot say which network carries it.
   */
  approveRefund: (id: string, momoNetwork?: 'MTN' | 'Telecel' | 'AirtelTigo') =>
    request<{ id: string; status: 'approved' }>(`/admin/refunds/${id}/approve`, {
      method: 'POST',
      body: { momoNetwork },
    }),

  /** Superadmin only: put a mistakenly refused refund back in the queue. */
  reopenRefund: (id: string, note: string) =>
    request<{ id: string; status: 'pending' }>(`/admin/refunds/${id}/reopen`, { method: 'POST', body: { note } }),

  /**
   * Refusing needs a reason, and it is kept on the record. `delivered` (the
   * default) also marks the failed order completed and credits the agent.
   */
  rejectRefund: (id: string, note: string, delivered = true) =>
    request<{ id: string; status: 'rejected' }>(`/admin/refunds/${id}/reject`, {
      method: 'POST',
      body: { note, delivered },
    }),

  /**
   * Mark a refund as paid outside Paystack, a Starter Business account
   * cannot initiate third-party payouts at all, and this is the way through
   * that wall. `note` says how and where it was sent, and is required for the
   * same reason a refusal's reason is: nothing else confirms the claim.
   */
  settleRefundManually: (
    id: string,
    note: string,
    momoNetwork?: 'MTN' | 'Telecel' | 'AirtelTigo',
    confirmCheckedPaystack?: boolean,
  ) =>
    request<{ id: string; status: 'approved' }>(`/admin/refunds/${id}/settle-manually`, {
      method: 'POST',
      body: { note, momoNetwork, confirmCheckedPaystack },
    }),

  /** Profit and loss from the ledger, over a window of days, or every entry ever recorded. */
  financeStatement: (days: number | 'all' = 30) =>
    request<FinanceStatement>(`/admin/finance/statement?days=${days}`),

  /** All-time profit, adjusted for every order still open, see LedgerService.projectedProfit. */
  projectedProfit: () =>
    request<{ projectedProfit: number; earnedProfit: number; ownerDrawings: number; profitNow: number; projectedProfitNow: number }>(
      '/admin/finance/projected-profit',
    ),

  /**
   * Whether the catalogue's believed cost still matches what the supplier
   * actually charges, per product, going only by each product's most recent
   * sale, see `AdminService.catalogueAccuracy`. Already inside the profit
   * total on `financeStatement`; this only shows where a slice of it came
   * from, and which catalogue entries need a price update right now.
   */
  catalogueAccuracy: () =>
    request<
      {
        supplierCode: string
        name: string
        network: Network | null
        lastOrderRef: string
        /** Pesewas the catalogue said this bundle cost, at sale time. */
        believed: number
        /** Pesewas the supplier actually charged. */
        charged: number
        /** Pesewas. Positive means the catalogue overstated cost, net extra profit. Negative means a loss. */
        diff: number
        lastSoldAt: string
      }[]
    >('/admin/catalogue/accuracy'),

  /**
   * Active products priced above what the float can currently cover, plus
   * everything inactive for context, see `AdminService.floatRisk`. Purely
   * informational: nothing here changes a product's `active` flag itself,
   * that's still `setProductActive`.
   */
  floatRisk: () =>
    request<{
      /** One entry per known supplier, each judged against its own float independently. */
      floats: {
        provider: SupplierCode
        /** Pesewas, what tracked capital says this provider's float should
         *  hold right now, deliberately not the live reading (which only
         *  refreshes on an order and can sit stale for days). Null until a
         *  capital move has ever been logged for it. */
        floatReference: number | null
        /** When capital tracking itself began, not how fresh this figure is:
         *  `floatReference` is recomputed from every logged move up to now. */
        trackedSince: string | null
      }[]
      atRisk: Product[]
      inactive: Product[]
    }>('/admin/catalogue/float-risk'),

  adminUsers: () => request<PlatformUser[]>('/admin/users'),

  toggleUserStatus: (id: string) =>
    request<{ id: string; status: 'active' | 'suspended' }>(`/admin/users/${id}/status`, {
      method: 'PATCH',
    }),

  /** Profit earned by every agent combined, all-time. */
  agentSummary: () =>
    request<{ totalEarned: number; totalVolume: number; agentCount: number }>('/admin/agents/summary'),

  /** One agent's own earnings ledger, the drill-down behind a row on the Users page. */
  agentEarnings: (id: string) =>
    request<{ balance: number; earnings: Earning[] }>(`/admin/agents/${id}/earnings`),

  setProductTier: (
    productId: string,
    tier: 'supplierCost' | 'adminPrice' | 'standardPrice',
    value: number,
  ) =>
    request<Product>(`/admin/products/${encodeURIComponent(productId)}/tier`, {
      method: 'PATCH',
      body: { tier, value },
    }),

  /**
   * Put a product on sale, or take it off.
   *
   * The endpoint existed from the start and nothing ever called it, so there was
   * no way to withdraw a bundle from the shop without editing its price. The
   * server refuses to publish one still priced at cost.
   */
  /** Change your own number, on every profile you hold. */
  updatePhone: (phone: string) =>
    request<{ user: Session; profiles: Profile[] }>('/auth/me/phone', {
      method: 'PATCH',
      body: { phone },
    }),

  /** Tick a guided tour off this profile's "Learn" checklist. */
  markTourDone: (tourId: string) =>
    request<{ user: Session }>(`/auth/me/tours/${encodeURIComponent(tourId)}/done`, { method: 'POST' }),

  /** Dismissing or acting on the WhatsApp-channel popup both count as "seen". */
  markWhatsappChannelSeen: () =>
    request<{ user: Session }>('/auth/me/whatsapp-seen', { method: 'POST' }),

  /** Swap the session for another of this person's profiles. */
  switchProfile: (userId: string) =>
    request<AuthResult>('/auth/switch', { method: 'POST', body: { userId } }),

  /** Give yourself another profile. Creates no password and sends no link. */
  addProfile: (role: 'admin' | 'agent') =>
    request<{ id: string; role: Role; referralCode: string }>('/auth/profiles', {
      method: 'POST',
      body: { role },
    }),

  supplierFloat: (provider: SupplierCode) =>
    request<SupplierFloat>(`/admin/supplier/float?provider=${provider}`),

  /** Ask the provider directly what the float holds right now. A no-op for DataHub, which has no such endpoint; GMPL alone answers with a genuinely live figure. */
  refreshSupplierFloatLive: (provider: SupplierCode) =>
    request<SupplierFloat>(`/admin/supplier/float/refresh?provider=${provider}`, { method: 'POST' }),

  /**
   * James saying he moved his own money into or out of one provider's float.
   * `source` only matters for a top-up: 'reimbursement' means this is money
   * already collected from customers for that provider's charge, moved
   * across from Paystack to settle it, not fresh capital. Only that kind
   * reduces "already spent on bundles" on the Reserve panel.
   */
  logFloatCapital: (
    provider: SupplierCode,
    direction: 'in' | 'out',
    amount: number,
    note?: string,
    source?: 'external' | 'reimbursement',
  ) =>
    request<void>('/admin/supplier/float/capital', {
      method: 'POST',
      body: { provider, direction, amount, note, source, idempotencyKey: newIdempotencyKey() },
    }),

  /** Plain top-ups that might actually be Paystack money paying this provider back, not yet corrected. */
  floatCapitalNeedingReview: (provider: SupplierCode) =>
    request<CapitalNeedingReview[]>(`/admin/supplier/float/capital/needs-review?provider=${provider}`),

  /** One click: reclassifies a mislabeled top-up as a Paystack reimbursement instead of personal capital. */
  reclassifyFloatCapital: (id: string) =>
    request<void>(`/admin/supplier/float/capital/${id}/reclassify`, { method: 'PATCH' }),

  /** One click: cancels a top-up or reimbursement entirely, for one that was never a real movement at all. */
  reverseFloatCapital: (id: string) =>
    request<void>(`/admin/supplier/float/capital/${id}/reverse`, { method: 'PATCH' }),

  /** Refunds sent from someone's own pocket, not yet taken back out, see the Refunds page. */
  manualRefundAdvances: () => request<ManualRefundAdvance[]>('/admin/refunds/manual-advances'),

  /** Whoever fronted a manual refund has taken that exact amount back out. */
  reimburseManualRefund: (orderRef: string) =>
    request<void>(`/admin/refunds/manual-advances/${encodeURIComponent(orderRef)}/reimburse`, {
      method: 'POST',
    }),

  setProductActive: (productId: string, active: boolean) =>
    request<Product>(`/admin/products/${encodeURIComponent(productId)}/active`, {
      method: 'PATCH',
      body: { active },
    }),

  revenueByDay: (days = 7) => request<RevenueDay[]>(`/admin/reports/revenue?days=${days}`),

  setSetting: (key: keyof PlatformSettings, value: boolean | number | string) =>
    request<PlatformSettings>(
      '/admin/settings',
      { method: 'PATCH', body: { key, value } },
    ),

  adminSettings: () => request<PlatformSettings>('/admin/settings'),

  /** Replaces the whole routing table, not one entry, callers must send the full merged object. */
  setNetworkProviderRouting: (routing: Record<string, SupplierCode>) =>
    request<PlatformSettings>('/admin/settings/network-provider-routing', {
      method: 'PATCH',
      body: { routing },
    }),

  supplierCatalogue: () => request<SupplierSku[]>('/admin/supplier'),

  /**
   * Numbers a customer tried to buy for that DataHub has not approved yet.
   *
   * Every row is a refused sale. Their submission API is down, so these get
   * approved by hand in DataHub's dashboard.
   */
  pendingApprovals: () => request<PendingApproval[]>('/admin/beneficiaries'),

  /** When this was last actually checked with either provider, without triggering a check itself. */
  lastApprovalsCheck: () => request<string | null>('/admin/beneficiaries/last-checked'),

  /** Ask DataHub which of them have since been approved. */
  /** Ask DataHub which pending numbers they have approved. Rate-limited server-side. */
  recheckApprovals: () =>
    request<{
      checked: number
      approved: string[]
      released: number
      /** True when a check ran too recently and this call did nothing. */
      skipped?: boolean
      lastCheckedAt?: string
    }>('/admin/beneficiaries/recheck', { method: 'POST' }),

  /**
   * Try each provider's submission API. DataHub's is expected to fail (their
   * upstream 502s on every valid request); GMPL's is a real, working call.
   */
  submitApprovals: () =>
    request<{
      datahub: { submitted: number; error: string | null }
      gmpl: { submitted: number; error: string | null }
    }>('/admin/beneficiaries/submit', { method: 'POST' }),

  /** GMPL only, on demand, for a number that showed up since the last automatic sweep. */
  submitGmplApprovals: () =>
    request<{ submitted: number; error: string | null }>('/admin/beneficiaries/submit-gmpl', { method: 'POST' }),

  /** Checkpoint: these numbers were just copied to hand to DataHub by hand. */
  markApprovalsCopied: (phones: string[]) =>
    request<void>('/admin/beneficiaries/mark-copied', { method: 'POST', body: { phones } }),

  /**
   * Re-read every configured supplier's catalogue and make ours match.
   *
   * Each supplier is reported separately, and one that cannot be reached carries
   * an `error` while its rows are left exactly as they were, an outage at one
   * must not withdraw a catalogue that is fine.
   */
  syncSuppliers: () =>
    request<{
      sources: {
        provider: string
        label: string
        created: number
        updated: number
        repriced: number
        withdrawn: number
        unpriced: number
        /** Set when that supplier could not be reached; its rows are untouched. */
        error?: string
      }[]
      created: number
      updated: number
      repriced: number
      withdrawn: number
      unpriced: number
      productsUpdated: number
    }>('/admin/supplier/sync', { method: 'POST' }),

  /**
   * Set one markup across many products at once, and price them from it.
   *
   * `unpriced` catches products freshly imported from a supplier; `all` re-prices
   * a whole category deliberately.
   */
  applyMarkup: (input: {
    agentPercent: number
    walkupPercent: number
    scope: 'unpriced' | 'all'
    category?: string
  }) => request<{ updated: number }>('/admin/products/markup', { method: 'POST', body: input }),

  /**
   * What's waiting to be told to agents, consolidated, one row per product,
   * not one per edit. See `PendingPriceChange` on the server.
   */
  pendingPriceChanges: () =>
    request<
      {
        productId: string
        name: string
        network: Network | null
        /** Pesewas agents last knew about, what a round-tripping edit collapses back to. */
        baselinePrice: number
        /** Pesewas right now, after however many edits happened since. */
        currentPrice: number
        /** Currently-active agents who actually stock this, computed live, not frozen. */
        affectedAgents: number
        firstChangedAt: string
      }[]
    >('/admin/price-changes', { auth: true }),

  /** Send the consolidated digest and clear the pending list. */
  notifyPriceChanges: () =>
    request<{ productsNotified: number; agentsEmailed: number; agentsFailed: number }>(
      '/admin/price-changes/notify',
      { method: 'POST' },
    ),

  // Analytics: one call returns the whole page for a range, see InsightsService.
  analyticsInsights: (range: AnalyticsRange) =>
    request<Insights>(`/analytics/insights?from=${range.from}&to=${range.to}`),

  /** What to do this week, ranked, from live production data, see `DecisionsService`. */
  analyticsDecisions: () => request<AnalyticsDecisions>('/analytics/decisions'),

  /** Pull the latest from production now, instead of waiting for the hourly run. */
  analyticsRefresh: () => request<{ daysProcessed: number }>('/analytics/refresh', { method: 'POST' }),

  /** Superadmin: rebuild every order fact and the reserve history from `dateInt`. */
  analyticsRecomputeFrom: (dateInt: number) =>
    request<{ daysProcessed: number }>(`/analytics/recompute-from?date=${dateInt}`, { method: 'POST' }),
}

/**
 * A key that survives a retry of the same checkout attempt but differs between
 * two deliberate purchases. Generated once per confirm press.
 */
export function newIdempotencyKey(): string {
  const random =
    globalThis.crypto?.randomUUID?.() ??
    `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`
  return `chk-${random}`
}

// ─── Support inbox ──────────────────────────────────────────────────────────

export type TicketStatus = 'new' | 'working' | 'resolved'
export type InboxView = 'open' | 'mine' | 'unassigned' | 'resolved' | 'all'

export interface TicketRow {
  id: string
  number: number
  kind: string
  kindLabel: string
  name: string
  phone: string
  reference: string | null
  preview: string
  status: TicketStatus
  assignedTo: string | null
  mine: boolean
  createdAt: string
}

export interface TicketDetail {
  id: string
  number: number
  kind: string
  kindLabel: string
  name: string
  phone: string
  email: string | null
  message: string
  reference: string | null
  verifiedBy: 'phone' | 'seller' | 'account' | null
  shop: string | null
  signedIn: boolean
  status: TicketStatus
  assignedTo: string | null
  mine: boolean
  canAct: boolean
  resolvedBy: string | null
  resolvedAt: string | null
  createdAt: string
  order: {
    reference: string
    productName: string
    network: string | null
    recipient: string
    buyerPhone: string | null
    salePrice: number
    status: string
    refunded: boolean
    soldBy: string | null
    createdAt: string
    completedAt: string | null
  } | null
  notes: { id: string; body: string; system: boolean; author: string | null; createdAt: string }[]
}

export interface SupportStaffMember {
  id: string
  name: string
  email: string
  phone: string
  status: string
  onDuty: boolean
  pendingSetup: boolean
}

export const supportApi = {
  inbox: (view: InboxView) =>
    request<{ counts: { open: number; mine: number; unassigned: number }; tickets: TicketRow[] }>(`/support/inbox?view=${view}`),
  ticket: (id: string) => request<TicketDetail>(`/support/inbox/${id}`),
  claim: (id: string) => request<TicketDetail>(`/support/inbox/${id}/claim`, { method: 'POST' }),
  setStatus: (id: string, status: TicketStatus) =>
    request<TicketDetail>(`/support/inbox/${id}/status`, { method: 'PATCH', body: { status } }),
  addNote: (id: string, body: string) => request<TicketDetail>(`/support/inbox/${id}/notes`, { method: 'POST', body: { body } }),
  assign: (id: string, userId: string | null) =>
    request<TicketDetail>(`/support/inbox/${id}/assign`, { method: 'POST', body: { userId } }),

  staff: () => request<SupportStaffMember[]>('/support/staff'),
  addStaff: (body: { name: string; email: string; phone: string; confirmExisting?: boolean }) =>
    request<{
      id: string
      email: string
      setupLink: string | null
      emailed: boolean
      emailProblem: string | null
      addedToExistingAccount: boolean
    }>('/support/staff', { method: 'POST', body }),
  staffLink: (id: string) =>
    request<{ email: string; setupLink: string; emailed: boolean; emailProblem: string | null }>(`/support/staff/${id}/link`, {
      method: 'POST',
    }),
  suspendStaff: (id: string) => request<{ id: string; status: string }>(`/support/staff/${id}/suspend`, { method: 'POST' }),
  restoreStaff: (id: string) => request<{ id: string; status: string }>(`/support/staff/${id}/restore`, { method: 'POST' }),
}
