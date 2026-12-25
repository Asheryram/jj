import type {
  Earning,
  Order,
  Product,
  Transaction,
  User,
  Withdrawal,
} from '@prisma/client'
import type { OrderSplit } from '../domain/pricing'

/**
 * Persistence rows → API response shapes.
 *
 * These exist so column names never leak into the contract. The output shapes
 * are exactly the interfaces in `frontend/src/data/types.ts`; if one of these
 * functions changes, that file changes with it. Dates go out as ISO strings
 * because that is what the frontend's `format.ts` parses.
 */

/**
 * `provider` is carried when the caller loaded the supplier relation.
 *
 * Which supplier fulfils a product only matters once there is more than one, and
 * there will be: DataHub sells data and nothing else, so airtime, voice, SMS and
 * AFA have to come from somewhere else. An admin pricing a mixed catalogue needs
 * to see which row comes from where; a customer does not.
 *
 * Null rather than a guess when nothing is linked yet, an unfulfillable product
 * saying "datahub-gh" would be a claim nobody checked.
 */
type ProductRow = Product & { supplier?: { provider: string; updatedAt: Date; available: boolean } | null }

/**
 * What every product read must include for `toProduct` to be complete.
 *
 * Exported so no query can forget. When it was left to each call site, the update
 * paths did not load the relation, so editing a price returned a product whose
 * `provider` was null, and the row that had said `datahub-gh` a moment earlier
 * redrew as "no supplier". The data was fine; the response was simply missing a
 * join, which is the kind of bug that looks like data loss.
 */
export const PRODUCT_INCLUDE = { supplier: { select: { provider: true, updatedAt: true, available: true } } } as const

export function toProduct(row: ProductRow) {
  return {
    provider: row.supplier?.provider ?? null,
    id: row.id,
    category: row.category,
    network: row.network,
    name: row.name,
    validity: row.validity,
    supplierCost: row.supplierCost,
    /**
     * When the *catalogue's* belief about this cost last changed, Prisma's
     * `@updatedAt` on `supplier_products`, which moves whenever that provider
     * row is written, cost or otherwise. Not the same clock as the last real
     * delivery (`catalogueAccuracy.lastSoldAt`): this says how stale the
     * catalogue sync is, that says how stale the real-cost comparison is, and
     * a screen showing both has to be honest about which one it means.
     */
    supplierCostSyncedAt: row.supplier?.updatedAt?.toISOString() ?? null,
    adminPrice: row.adminPrice,
    standardPrice: row.standardPrice,
    agentMarkupBp: row.agentMarkupBp,
    walkupMarkupBp: row.walkupMarkupBp,
    /**
     * What the real cost actually was the last time a price on this product
     * was saved, see the column's own doc comment in schema.prisma for why
     * this is compared by value against today's real charge, not by date.
     * Null means never saved with a real figure in front of James yet.
     */
    pricedAgainstRealCost: row.pricedAgainstRealCost,
    pricedAgainstRealCostAt: row.pricedAgainstRealCostAt?.toISOString() ?? null,
    active: row.active,
    /**
     * The supplier's own stock signal, true when nothing is linked at all
     * (a checker/voucher product has no automated supplier to report
     * against, so there is nothing to call "out of stock"). Kept on the
     * PUBLIC shape too, unlike `provider`: a customer being told a bundle
     * they can see is out of stock is not a secret the way who supplies it
     * is, it is the whole reason `CatalogueService.snapshot` can filter a
     * still-`active` product out of the storefront without pretending it
     * was never on sale.
     */
    available: row.supplier?.available ?? true,
  }
}

/**
 * `supplierCost` is James's buying price and is commercially sensitive, an
 * agent seeing it can work out exactly what James makes. Admin-only (FR-6.x),
 * so every non-admin caller gets the field stripped rather than zeroed, which
 * would read as free.
 *
 * The markups go with it, and not as a matter of taste: a price and the markup
 * behind it give up the cost by division. Stripping one and keeping the other
 * would publish the same secret in two steps.
 */
export function toPublicProduct(row: ProductRow) {
  const {
    supplierCost: _cost,
    supplierCostSyncedAt: _syncedAt,
    agentMarkupBp: _agentBp,
    walkupMarkupBp: _walkupBp,
    pricedAgainstRealCost: _pricedAgainst,
    pricedAgainstRealCostAt: _pricedAgainstAt,
    // Who supplies it is nobody's business but the platform's.
    provider: _provider,
    ...rest
  } = toProduct(row)
  return rest
}

/**
 * What the buyer-email feature did for this order, as a badge:
 * none (no address), pending (nothing sent yet), sent, failed.
 */
export function emailStatusOf(
  row: Pick<Order, 'buyerEmail' | 'emailFailure' | 'emailReceivedAt' | 'emailDeliveredAt' | 'emailRefundedAt'>,
): 'none' | 'pending' | 'sent' | 'failed' {
  if (!row.buyerEmail) return 'none'
  if (row.emailFailure) return 'failed'
  return row.emailReceivedAt || row.emailDeliveredAt || row.emailRefundedAt ? 'sent' : 'pending'
}

export function toOrder(row: Order) {
  return {
    id: row.id,
    reference: row.reference,
    productId: row.productId,
    productName: row.productName,
    network: row.network,
    category: row.category,
    recipient: row.recipient,
    salePrice: row.salePrice,
    split: row.split as unknown as OrderSplit,
    soldByCode: row.soldByCode,
    soldByAgentName: row.soldByAgentName,
    status: row.status,
    createdAt: row.createdAt.toISOString(),
    /** When this order actually delivered. Null for anything else, including a failed one, see `Order.completedAt`. */
    completedAt: row.completedAt?.toISOString() ?? null,
    paidWith: row.paidWith,
    buyer: row.buyer,
    buyerPhone: row.buyerPhone,
    /** Only `toOrder` (admins) carries the address itself; every other view strips it. */
    buyerEmail: row.buyerEmail,
    emailStatus: emailStatusOf(row),
    ...(row.voucherSerial && row.voucherPin
      ? { voucher: { serial: row.voucherSerial, pin: row.voucherPin } }
      : {}),
    ...(row.refunded ? { refunded: true } : {}),
  }
}

/**
 * An order as a non-admin may see it.
 *
 * The stored split is the whole sale: the supplier's cost, James's margin and
 * every agent's cut. None of that is anyone's business but the business's.
 * An agent sees only their own line (what they paid for the bundle and what
 * they kept); a customer or guest sees no shares at all. The processing fee
 * stays, since the buyer paid it. Admins use `toOrder` itself.
 */
export function toOrderFor(row: Order, viewerId: string | null | undefined) {
  const { buyerEmail: _address, ...order } = toOrder(row)
  const split = order.split
  return {
    ...order,
    split: {
      supplierCost: 0,
      processingFee: split?.processingFee ?? 0,
      shares: viewerId ? (split?.shares ?? []).filter((share) => share.userId === viewerId) : [],
    } satisfies OrderSplit,
  }
}

/**
 * What a guest may see about an order they can quote the reference for (FR-4.9
 * order tracking). The split is who-earned-what across the whole chain and is
 * nobody's business but the participants'.
 */
export function toTrackedOrder(row: Order) {
  const { split: _private, buyerEmail: _address, emailStatus: _status, ...rest } = toOrder(row)
  return rest
}

export function toTransaction(row: Transaction) {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    description: row.description,
    reference: row.reference,
    createdAt: row.createdAt.toISOString(),
  }
}

export function toEarning(row: Earning) {
  return {
    id: row.id,
    type: row.type,
    amount: row.amount,
    balanceAfter: row.balanceAfter,
    description: row.description,
    reference: row.reference,
    ...(row.productName ? { productName: row.productName } : {}),
    depth: row.depth,
    createdAt: row.createdAt.toISOString(),
  }
}

export function toWithdrawal(row: Withdrawal) {
  return {
    id: row.id,
    // So the admin queue can cross-reference the requesting agent's current
    // account status, a suspended agent's already-queued payout otherwise
    // looks identical to any other request.
    userId: row.userId,
    agentName: row.agentName,
    agentPhone: row.agentPhone,
    amount: row.amount,
    /** Frozen at request time, see `WithdrawalsService.request`. What's actually held is `amount + transferFee`. */
    transferFee: row.transferFee,
    momoNetwork: row.momoNetwork,
    status: row.status,
    requestedAt: row.requestedAt.toISOString(),
    /** Paystack's word on the transfer, or 'manual'/'unknown', same shape as a refund's. */
    transferStatus: row.transferStatus,
    /** Paystack's own code for the transfer, what their dashboard search finds. */
    transferCode: row.transferCode,
    /** Why it hasn't gone, or how it was sent by hand, when either is known. */
    transferNote: row.transferNote,
    paidAt: row.paidAt?.toISOString() ?? null,
  }
}

/** The `Session` the frontend stores after login. No balance, no password. */
export function toSession(row: User) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    referralCode: row.referralCode,
    uplineCode: row.uplineCode,
    /**
     * Carried so the app can show an agent what they are waiting for.
     *
     * A pending agent is allowed to sign in, being told their password is wrong
     * would send them round in circles, so the client needs to know that they
     * are approved before it offers them selling tools they cannot use.
     */
    status: row.status,
    /** Why an application was refused. Shown to them, so it travels with them. */
    statusNote: row.statusNote,
    /**
     * Which `whatsappChannelUrl` this agent has already been shown the join
     * popup for. Compared against the current setting, not a plain flag, see
     * the field's own comment on the schema.
     */
    whatsappChannelSeenUrl: row.whatsappChannelSeenUrl,
    /** Guided tours finished, for the "Learn" checklist. */
    toursCompleted: row.toursCompleted,
  }
}

export function toPlatformUser(row: User, referredByName: string | null, orders: number) {
  return {
    id: row.id,
    name: row.name,
    phone: row.phone,
    email: row.email,
    role: row.role,
    status: row.status,
    balance: row.balance,
    orders,
    referredBy: referredByName,
    joinedAt: row.joinedAt.toISOString(),
  }
}
