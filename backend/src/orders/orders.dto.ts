import {
  IsBoolean,
  IsEmail,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator'
import { KNOWN_PROVIDERS, type SupplierProviderCode } from '../supplier/providers'

const GH_PHONE = /^0\d{9}$/

export class PlaceOrderDto {
  @IsString()
  productId!: string

  /** FR-4.1 / FR-4.2, the number that receives the bundle. */
  @Matches(GH_PHONE, { message: 'A Ghana number needs 10 digits.' })
  recipient!: string

  /** Where the receipt goes. Defaults to the recipient. */
  @IsOptional()
  @Matches(GH_PHONE, { message: 'A Ghana number needs 10 digits.' })
  buyerPhone?: string

  /**
   * Optional. Where the buyer wants three notices: order received, delivered,
   * refund sent. Nothing else is ever sent to it.
   */
  @IsOptional()
  @IsEmail({}, { message: 'That email does not look right.' })
  @MaxLength(120)
  buyerEmail?: string

  /** FR-4.8, a guest gives a name or gets 'Guest'. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  buyerName?: string

  @IsIn(['wallet', 'momo'], { message: 'Choose how you would like to pay.' })
  payWith!: 'wallet' | 'momo'

  /** The sell link the buyer arrived through (FR-5.7). */
  @IsOptional()
  @IsString()
  @MaxLength(24)
  sellerCode?: string | null

  /**
   * Idempotency key (§4.4). A double-tapped Confirm button on a flaky connection
   * must not produce two debits and two deliveries. The client generates one per
   * checkout attempt; replaying it returns the original order untouched.
   */
  @IsOptional()
  @IsString()
  @MinLength(8)
  @MaxLength(64)
  idempotencyKey?: string

  /**
   * Admin only: buy this bundle even though customers cannot, because it is
   * off sale or its supplier is not the one its network is routed to. For
   * trying a supplier before customers see it, or buying from one supplier
   * while customers are sold another's. A normal sale in every other way.
   */
  @IsOptional()
  @IsBoolean()
  anySupplier?: boolean
}

export class TrackOrderDto {
  @IsString()
  @MinLength(4)
  reference!: string

  @IsString()
  @MinLength(4, { message: 'Enter the phone number used for the order.' })
  phone!: string
}

export class VerifyRecipientDto {
  @IsString()
  productId!: string

  @Matches(GH_PHONE, { message: 'A Ghana number needs 10 digits.' })
  recipient!: string
}

export class ProviderReferenceDto {
  /** Exactly as the delivery partner's dashboard shows it. */
  @IsString()
  @MinLength(3, { message: 'Paste the reference from the delivery partner.' })
  @MaxLength(80)
  reference!: string

  /** True when it was ordered again by hand on their dashboard, a new attempt. */
  @IsBoolean()
  reorderedByHand!: boolean

  /**
   * Where it was ordered again, when that was a different supplier from the
   * one the order was sold through (a GMPL order that timed out, re-sent by
   * hand from DataHub's dashboard). The reference is then checked with that
   * supplier, and the order moves to its matching bundle so the cost lands on
   * the right float. Only with `reorderedByHand`. Omit for the same supplier.
   */
  @IsOptional()
  @IsIn([...KNOWN_PROVIDERS])
  provider?: SupplierProviderCode

  @IsOptional()
  @IsString()
  @MaxLength(300)
  note?: string
}

export class ResolveOrderDto {
  @IsIn(['delivered', 'rejected'])
  outcome!: 'delivered' | 'rejected'

  /**
   * Why this is being decided by hand rather than by the provider's own
   * answer. Required and kept on the record, same reason a refund refusal
   * requires one: nothing else here confirms the claim.
   */
  @IsString()
  @MinLength(5, { message: 'Say why you are resolving this by hand.' })
  @MaxLength(500)
  note!: string

  /**
   * Marking it failed because the customer already has their money back by
   * hand. Records the refund as paid rather than queueing it to be paid again.
   */
  @IsOptional()
  @IsBoolean()
  alreadyRefunded?: boolean

  /** The network it was sent on, when the payment did not report one. */
  @IsOptional()
  @IsIn(['MTN', 'Telecel', 'AirtelTigo'])
  momoNetwork?: 'MTN' | 'Telecel' | 'AirtelTigo'
}

export class RetryDispatchDto {
  /**
   * What was checked before retrying, the delivery partner's own dashboard,
   * specifically, for this recipient. Required and kept on the record, same
   * reason `ResolveOrderDto.note` is: a retry is only safe once a human has
   * confirmed the first attempt genuinely never landed, and this is the
   * record of that confirmation, not a guess.
   */
  @IsString()
  @MinLength(5, { message: 'Say what you checked before retrying.' })
  @MaxLength(500)
  note!: string
}

export class ReorderDto {
  /**
   * Why this failed order is being reordered. Required and kept on the
   * record, though for a different reason than `RetryDispatchDto.note`: a
   * `rejected` outcome already means DataHub, or our own validation, said no
   * outright, there is no ambiguity to have checked on a dashboard, only a
   * decision that the reason for the rejection no longer applies.
   */
  @IsString()
  @MinLength(5, { message: 'Say why this is being reordered.' })
  @MaxLength(500)
  note!: string

  /** Required for an order marked failed by hand, see `FulfilmentService.reorder`. */
  @IsOptional()
  @IsBoolean()
  confirmMarkedFailed?: boolean

  /**
   * Which supplier SKU to fulfil this against, chosen by the admin from the
   * live catalogue at reorder time rather than reused from the order's own
   * frozen `supplierCodeAtSale`.
   *
   * Deliberately not silently reused, for two reasons: it can be stale in a
   * way nobody caused, see the migration that left it `null` on every order
   * still open when `supplier_code_at_sale` was introduced, and the cost
   * behind a SKU moves over time, so the admin needs to see today's price
   * against what the customer already paid before deciding this is still
   * worth fulfilling, not after.
   */
  @IsString()
  @MinLength(1, { message: 'Choose which bundle this should be fulfilled against.' })
  supplierCode!: string
}

export class AcknowledgeConflictDto {
  /** What was checked to confirm this is safe to clear. Kept on the record. */
  @IsString()
  @MinLength(5, { message: 'Say what you checked.' })
  @MaxLength(500)
  note!: string
}

export class ReverseOrderOutcomeDto {
  /**
   * Why this outcome is being reversed. Required: this undoes a settled
   * order's money, and the record has to say who decided and why.
   */
  @IsString()
  @MinLength(5, { message: 'Say why this outcome is being reversed.' })
  @MaxLength(500)
  note!: string

  /**
   * The status the admin saw when they clicked, so a retry or a second admin
   * cannot silently flip the order back. See `FulfilmentService.reverseOutcome`.
   */
  @IsOptional()
  @IsIn(['completed', 'failed'])
  expectedStatus?: 'completed' | 'failed'
}

/** An admin adding, correcting or removing the buyer's email on an existing order. */
export class SetOrderEmailDto {
  /** Blank or null removes it. */
  @IsOptional()
  @IsEmail({}, { message: 'That email does not look right.' })
  @MaxLength(120)
  email?: string | null
}
