import type { SupplierCode } from '../lib/suppliers'
/**
 * Domain types for the JamesDataConsult platform.
 *
 * Money is ALWAYS an integer number of pesewas, never a float. GHS 12.50 is
 * 1250. This mirrors the rule in skills-breakdown.md §2 and keeps the mock
 * layer honest about how the real API will behave.
 */
export type Pesewas = number

export type Network = 'MTN' | 'Telecel' | 'AirtelTigo'

export type Category = 'data' | 'airtime' | 'voice' | 'sms' | 'afa' | 'checker' | 'mashup'

/** FR-4.4, the only legal order states. */
export type OrderStatus =
  /** Placed, but the customer has not paid yet. Nothing is delivered from here. */
  | 'awaiting_payment'
  | 'pending'
  | 'processing'
  /** Paid for, held until the provider approves the recipient's number. */
  | 'awaiting_approval'
  | 'completed'
  | 'failed'

/** FR-1.5, Customer and Agent, with Admin as a separate elevated role. */
export type Role =
  | 'customer'
  | 'agent'
  | 'admin'
  /**
   * Runs the platform, as opposed to the business on it.
   *
   * Passes every admin check (see `satisfies` in the server's auth guard) so a
   * superadmin sees the admin screens plus the platform team page. The reverse is
   * never true: an admin cannot create accounts or change roles.
   */
  | 'superadmin'

/** Movements against a customer wallet (FR-2.4). */
export type TxType = 'topup' | 'purchase' | 'refund'

/** Movements against an agent's earnings account. */
export type EarningType = 'sale' | 'downline' | 'reversal' | 'withdrawal'

/**
 * `approved` is not delivered, Paystack (or a manual send) still has to
 * confirm it, landing on `paid` or `failed`. Was missing those two entirely
 * until the frontend had any way to reach them: `paid` only ever came from a
 * live Paystack transfer webhook before `WithdrawalsService.settleManually`
 * existed, and `failed` only from a refused/reversed transfer.
 */
export type WithdrawalStatus = 'pending' | 'approved' | 'paid' | 'failed' | 'rejected'

/**
 * Mirrors `UserStatus` in the Prisma schema, all four states, not two.
 *
 * Declaring only `active | suspended` made every `status === 'active' ? a : b`
 * in the admin screens render a *pending* agent as "Suspended", and offer a
 * "Reactivate" button that skipped the approval flow entirely: no `decidedBy`,
 * no `decidedAt`, and no email telling the agent they may start selling.
 */
export type UserStatus = 'pending' | 'active' | 'rejected' | 'suspended'

/**
 * Three prices per product: what James pays, what he charges agents, and what he
 * charges a walk-up customer himself. There is no ceiling, an agent sets their
 * own retail price anywhere above what they pay.
 */
export interface Product {
  id: string
  category: Category
  /** null for products that are not network-specific (checkers). */
  network: Network | null
  name: string
  /** Short descriptor shown under the name, e.g. "Non-expiry" or "30 days". */
  validity: string
  /** What James pays DataHub GH / the voucher supplier. Admin-only. */
  supplierCost: Pesewas
  /**
   * When the catalogue's belief about `supplierCost` last changed, a sync,
   * not necessarily a real delivery. Null once when nothing has ever synced
   * this row. See `catalogueAccuracy`'s `lastSoldAt` for the other clock: how
   * recent the *real* charge being compared against is, which is a different
   * question and can easily disagree with this one.
   */
  supplierCostSyncedAt?: string | null
  /** What James charges agents. This is a top-level agent's cost floor. */
  adminPrice: Pesewas
  /** What a walk-up customer pays with no agent link (FR-3.5). */
  standardPrice: Pesewas
  /**
   * The markup behind each price, in basis points over cost (1500 = 15%).
   *
   * Admin-only, and for the same reason `supplierCost` is: a price divided by
   * its markup gives the cost back. Undefined for everyone else, because the
   * server strips both together.
   *
   * Purely a record of intent, shown next to a price and used when applying a
   * bulk markup, a catalogue sync moves `supplierCost` alone and never
   * touches a price James already set, so these don't "keep a margin alive"
   * across a sync the way they once did; see `AdminService.syncSupplierCosts`.
   */
  agentMarkupBp?: number
  walkupMarkupBp?: number
  /**
   * What the real cost actually was the last time a price on this product was
   * saved (`AdminService.setTier`). Null until the first save that had a real
   * figure to check against. Admin-only, same reason as the rest of this cost
   * neighbourhood.
   *
   * Compared by *value* against today's real charge, not by date: a fresh
   * delivery that repeats the same number James already priced against is not
   * news, so "up to date" means the two numbers currently agree, not merely
   * that this save is recent.
   */
  pricedAgainstRealCost?: Pesewas | null
  /** When the save behind `pricedAgainstRealCost` happened. */
  pricedAgainstRealCostAt?: string | null
  /**
   * Which supplier fulfils this, when one is linked. Admin-only.
   *
   * Null while nothing is linked, rather than defaulting to the one supplier we
   * happen to have, an unfulfillable product naming a provider would be a claim
   * nobody checked. Matters once the catalogue is mixed: DataHub sells data only,
   * so airtime, voice, SMS and AFA must come from elsewhere.
   */
  provider?: string | null
  active: boolean
  /**
   * The supplier's own stock signal, unlike `provider` this is sent to
   * everyone: a customer being told a bundle is out of stock isn't a secret,
   * it's why an `active` (on-sale) bundle can still be absent from their own
   * storefront listing (`CatalogueService.snapshot` filters on it), and why
   * placing an order for one anyway is refused. True when nothing is linked
   * at all (a checker/voucher has no automated supplier to report against).
   */
  available: boolean
  /**
   * Admin payload only: whether customers and agents can see and buy this
   * right now (on sale, in stock, and from the supplier its network is routed
   * to). Absent for everyone else, whose catalogue is already filtered.
   */
  onSaleToCustomers?: boolean
}

/** An agent's chosen resale price for one product (FR-3.4). */
export interface AgentPrice {
  productId: string
  resalePrice: Pesewas
}

/**
 * One participant's cut of a single order. The chain always balances:
 * `salePrice === supplierCost + sum(shares.margin)`.
 */
export interface SplitShare {
  userId: string
  name: string
  /** 'admin' is James; 'agent' is anyone in the referral chain below him. */
  role: 'admin' | 'agent'
  /** How far above the seller this participant sits. 0 = the seller. */
  depth: number
  paid: Pesewas
  charged: Pesewas
  margin: Pesewas
}

export interface OrderSplit {
  supplierCost: Pesewas
  shares: SplitShare[]
  /** Paystack's fee, passed on to the buyer as its own line, never a margin. */
  processingFee: Pesewas
}

export interface Order {
  id: string
  reference: string
  productId: string
  productName: string
  network: Network | null
  category: Category
  recipient: string
  /** What the buyer actually paid. */
  salePrice: Pesewas
  /** How that money was divided, snapshotted at purchase time. */
  split: OrderSplit
  /** Referral code of the agent whose sell link was used, if any. */
  soldByCode: string | null
  /** The agent's name at the moment of sale, frozen alongside `soldByCode`. Null for a direct sale. */
  soldByAgentName: string | null
  status: OrderStatus
  createdAt: string
  /** When this order actually delivered. Null for anything else, including a failed one. */
  completedAt: string | null
  /**
   * Admin only: when a failed order actually failed. There is no dedicated
   * column for this the way `completedAt` is one, it is read off the refund
   * request created in the same transaction that settled the order, so it is
   * null for the rare failed order that never collected any money at all
   * (nothing to refund, nothing to time it against).
   */
  failedAt?: string | null
  /** Present only for result-checker orders (FR-4.7). */
  voucher?: { serial: string; pin: string }
  /** Set when the order failed and the buyer was refunded (FR-2.7). */
  refunded?: boolean
  /**
   * What the optional buyer-email notices did for this order. Everyone sees the
   * badge; only admins ever receive `buyerEmail` itself.
   */
  emailStatus?: 'none' | 'pending' | 'sent' | 'failed'
  buyerEmail?: string | null
  /**
   * Only meaningful when `status === 'failed'`, undefined otherwise. `false`
   * means a Mobile Money charge never actually went through, nothing was
   * ever taken, so there is nothing owed back and nothing to retry except the
   * payment itself. `true` means the payment succeeded and the delivery
   * failed afterward, the case `refunded`/refund language actually applies
   * to. The two read identically as "failed" without this.
   */
  paymentCollected?: boolean
  /** How the buyer paid, a wallet, or Mobile Money at checkout. */
  paidWith: 'wallet' | 'momo'
  /** Display name of the buyer; 'Guest' for an account-less purchase. */
  buyer: string
  buyerPhone: string
  /**
   * Admin only: what the supplier actually charged, when known, can differ
   * from `split.supplierCost`, the estimate frozen in at sale time. Null for
   * anyone else, and for an order the supplier has not yet reported a real
   * charge for.
   */
  actualSupplierCost?: number | null
  /**
   * What Paystack actually kept, from their own reply, admin only, and null
   * for a wallet-paid order (the fee was already paid once at top-up time).
   * Not the same as `split.processingFee`, which is only the estimate shown
   * to the buyer at checkout.
   */
  paystackFee?: number | null
  /**
   * Admin only: how the order's own provider reference reads. 'manual' only
   * ever means DataHub (a `manual_`-prefixed reference, a person on their
   * side has to clear it by hand); GMPL has no equivalent, so every GMPL
   * order reads 'code' here too, alongside DataHub's own automated ones, see
   * `provider` to tell those two apart. Null when the provider hasn't
   * replied with a reference yet. Not predictable from anything else about
   * the order, and the reason a DataHub manual-routed one can take much
   * longer to settle than an identical automated one.
   */
  fulfilmentReference?: 'manual' | 'code' | null
  /**
   * Admin only: DataHub's own numeric ticket ID for a manual-routed order,
   * pulled from the reference they gave us, null unless `fulfilmentReference`
   * is 'manual'. What admin would quote to DataHub's support when chasing one.
   */
  manualOrderNumber?: string | null
  /**
   * Admin only: true when an admin forced this order's outcome by hand
   * (resolve manually) rather than DataHub's webhook or the reconciler ever
   * confirming it. Unrelated to `fulfilmentReference` being 'manual', which
   * is about DataHub routing the purchase to their own staff, not ours.
   */
  resolvedManually?: boolean
  /**
   * Admin only: true when this order's most recent dispatch attempt came
   * back `unknown` (the delivery partner never answered at all, no
   * reference exists to check with) and the order is still `pending` or
   * `processing`. Without this, a genuinely stuck order looks identical to
   * a normal, healthy in-flight one everywhere the plain `status` is shown,
   * an admin had to open every order to find out which was which.
   */
  dispatchUnresolved?: boolean
  /**
   * Admin only: where a failed order's refund actually stands, when it isn't
   * already `approved` (that case is `refunded` instead, see above). A
   * person always decides a refund, so `pending` means one is genuinely
   * waiting on a click; `rejected` means an admin refused it. Null when
   * nothing was ever owed back.
   */
  refundStatus?: 'pending' | 'rejected' | null
  /** Admin only: which actual supplier fulfilled this order, DataHub or GMPL. */
  provider?: SupplierCode
}

/** Customer wallet ledger entry (FR-2.4). */
export interface Transaction {
  id: string
  type: TxType
  amount: Pesewas
  balanceAfter: Pesewas
  description: string
  reference: string
  createdAt: string
}

/** Agent earnings ledger entry. Credited by sales, debited by withdrawals. */
export interface Earning {
  id: string
  type: EarningType
  amount: Pesewas
  balanceAfter: Pesewas
  description: string
  reference: string
  /** Which product produced this, for the agent's own reporting. */
  productName?: string
  /** 0 = their own sale; 1+ = a sale made by someone below them. */
  depth: number
  createdAt: string
}

/** One turn of the " Assistant " conversation, kept client-side and replayed on each message. */
export interface ChatTurn {
  role: 'user' | 'assistant'
  content: string
}

export interface SubAgent {
  id: string
  name: string
  phone: string
  referralCode: string
  /** Whose link they joined through. */
  uplineCode: string | null
  joinedAt: string
  orders: number
  /** Volume this sub-agent has sold. */
  volume: Pesewas
  /** What their upline has earned from that volume. */
  earnedForUpline: Pesewas
  /** Last completed order, or null if they have never sold anything. */
  lastSaleAt: string | null
  /** Markup this agent adds over their own cost, as a percentage. */
  markupPercent?: number
  status: UserStatus
}

export interface PlatformUser {
  id: string
  name: string
  phone: string
  email: string
  role: Role
  status: UserStatus
  /** Customers: spendable wallet. Agents: withdrawable earnings. */
  balance: Pesewas
  orders: number
  /** Agents only: total GHS sold on completed orders, all-time. Zero for anyone else. */
  salesVolume: Pesewas
  /** Agents only: lifetime profit earned, before any withdrawal, not the same as `balance`. Zero for anyone else. */
  totalEarned: Pesewas
  referredBy: string | null
  joinedAt: string
}

export interface WithdrawalRequest {
  id: string
  /** So the admin queue can cross-reference the requesting agent's current account status. */
  userId: string
  agentName: string
  agentPhone: string
  amount: Pesewas
  /** Frozen at request time, held on top of `amount`. What's actually reserved is `amount + transferFee`. */
  transferFee: Pesewas
  momoNetwork: Network
  status: WithdrawalStatus
  requestedAt: string
  /** Paystack's word on the transfer: pending, success, failed, otp, manual, unknown. */
  transferStatus: string | null
  /** Paystack's own code for the transfer (`TRF_…`), what their dashboard search finds. */
  transferCode?: string | null
  /** Why it hasn't gone, or how it was sent by hand, when either is known. */
  transferNote: string | null
  paidAt: string | null
}

export interface Session {
  id: string
  name: string
  phone: string
  email: string
  role: Role
  referralCode: string
  /** Referral code of this agent's upline. null means directly under James. */
  uplineCode: string | null
  /**
   * Whether this account may trade yet.
   *
   * An agent applies rather than simply signing up, so a new one is `pending`
   * until approved. They are allowed to sign in, telling them their password is
   * wrong would send them round in circles, so the app has to know not to offer
   * selling tools that cannot work.
   */
  status: 'pending' | 'active' | 'rejected' | 'suspended'
  /** Why an application was refused. Shown to them. */
  statusNote: string | null
  /**
   * Which `whatsappChannelUrl` this profile has already been shown the join
   * popup for. Compare against the current setting, not just truthy/falsy, a
   * channel James replaces later should be shown again, once.
   */
  whatsappChannelSeenUrl: string | null
  /** Guided tours this profile has finished, by tour id (see `tours/`). */
  toursCompleted: string[]
}
