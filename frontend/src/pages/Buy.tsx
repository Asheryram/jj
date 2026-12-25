import { useEffect, useMemo, useState, type ReactNode } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { useStore } from '../state/store'
import { useShopPath } from '../lib/shopPath'
import { api } from '../lib/api'
import { checkoutTotal } from '../lib/pricing'
import { cedis, dateTime } from '../lib/format'
import { checkPhone, prettyPhone } from '../lib/networks'
import type { Network, Order, OrderSplit } from '../data/types'
import { CATEGORY_META } from '../components/categories'
import { isAdmin } from '../lib/roles'
import { SeasonalCelebration } from '../components/SeasonalMoments'
import {
  Badge,
  Button,
  Callout,
  Card,
  CopyField,
  EmptyState,
  Field,
  NetworkChip,
  Spinner,
  Stepper,
  TextInput,
  cn,
} from '../components/ui'
import {
  AlertIcon,
  CertificateIcon,
  CheckIcon,
  ChevronLeftIcon,
  ClockIcon,
  CopyIcon,
  ReceiptIcon,
  RefreshIcon,
  SearchIcon,
  ShieldIcon,
  TrendUpIcon,
  WalletIcon,
  WhatsAppIcon,
  XIcon,
} from '../components/icons'

const STEPS = ['Bundle', 'Number', 'Confirm', 'Done']

/**
 * NFR-4.2, four steps, and the stepper says so out loud. Step 1 is already
 * satisfied by arriving here with a product chosen.
 *
 * Works signed in or as a guest (FR-4.8): a customer arriving on an agent's
 * sell link must be able to buy without creating an account, or the sell link
 * is worthless.
 */
/** The last few numbers bought for on this device, newest first. Never sent anywhere. */
const RECENT_KEY = 'jdc.recentNumbers'

function readRecentNumbers(): string[] {
  try {
    const parsed = JSON.parse(localStorage.getItem(RECENT_KEY) ?? '[]') as unknown
    return Array.isArray(parsed) ? parsed.filter((n): n is string => typeof n === 'string').slice(0, 3) : []
  } catch {
    return []
  }
}

function rememberNumber(phone: string) {
  try {
    localStorage.setItem(RECENT_KEY, JSON.stringify([phone, ...readRecentNumbers().filter((n) => n !== phone)].slice(0, 3)))
  } catch {
    // A convenience only.
  }
}

export default function Buy() {
  const { productId } = useParams()
  const navigate = useNavigate()
  const {
    products,
    session,
    sellerCode,
    sellerName,
    customerBalance,
    retailPrice,
    previewSplit,
    paystackFeeBp,
    placeOrder,
    watchOrder,
    orders,
  } = useStore()

  const shopPath = useShopPath()
  const [params] = useSearchParams()

  const product = products.find((p) => p.id === productId)

  const [step, setStep] = useState(1)
  /**
   * Prefilled from `?recipient=`, when "Order again" or a similar link
   * carries the number the app already knows about, otherwise blank, same
   * as before.
   */
  const [recipient, setRecipient] = useState(() => params.get('recipient') ?? '')
  const [touched, setTouched] = useState(false)
  const [ownNumber, setOwnNumber] = useState(true)
  const [buyerPhone, setBuyerPhone] = useState('')
  const [buyerEmail, setBuyerEmail] = useState('')
  const [payChoice, setPayChoice] = useState<'wallet' | 'momo' | null>(null)
  const [orderId, setOrderId] = useState<string | null>(null)
  const [placing, setPlacing] = useState(false)
  const [failure, setFailure] = useState('')
  /**
   * Whether this number needs the provider's one-time setup before it can
   * receive anything.
   *
   * Informational, never a block. It used to stop the sale outright, on the
   * reasoning that DataHub refuses to deliver to an unapproved number, true,
   * but the wrong response to it: it turned away every first-time MTN customer
   * with a message about somebody else's approved list. The order is taken and
   * held instead, and this just sets the expectation before they pay.
   */
  const [checking, setChecking] = useState(false)
  const [needsSetup, setNeedsSetup] = useState(false)
  /** The provider could not be asked, and the number is new to us: try again shortly. */
  const [needsRetry, setNeedsRetry] = useState(false)
  /** The number is on a different network from this bundle. The one answer that stops a sale. */
  const [wrongNetwork, setWrongNetwork] = useState<Network | null>(null)

  const placed = useMemo(
    () => (orderId ? orders.find((o) => o.id === orderId) : undefined),
    [orderId, orders],
  )

  /**
   * Re-enter at the receipt: /buy/:productId?order=<id>.
   *
   * Used by the return trip from Paystack, so a paid order lands on the same
   * receipt (with the same delivery watching and the same wording) as one paid
   * from the wallet. The alternative was a second copy of this screen on the
   * payment page, which would drift out of step with this one.
   */
  const resumeId = params.get('order')
  useEffect(() => {
    if (!resumeId || orderId) return
    setOrderId(resumeId)
    setStep(3)
    watchOrder(resumeId)
  }, [resumeId, orderId, watchOrder])

  if (!product) {
    // The bundle can be missing from the shop while the order is perfectly
    // real: the catalogue only lists the provider routed *now*, so an order
    // bought before a provider switch has no listed bundle any more. The
    // receipt still has to show, it is built from the order alone.
    if (placed) {
      return (
        <div className="mx-auto max-w-lg px-4 py-6 sm:py-8">
          <h1 className="sr-only">Your order {placed.reference}</h1>
          <OrderReceipt
            placed={placed}
            sellerName={sellerName}
            signedIn={Boolean(session)}
            sessionUserId={session?.id ?? null}
            customerBalance={customerBalance}
            shopTo={shopPath('/shop')}
            trackTo={shopPath('/track')}
          />
        </div>
      )
    }
    // Returning to a receipt whose order is still being fetched: wait for
    // it rather than flashing "not found" at someone who has just paid.
    if (resumeId) {
      return (
        <div className="py-16 text-center">
          <Spinner className="mx-auto size-6 text-brand-600 dark:text-brand-300" />
        </div>
      )
    }
    return (
      <div className="mx-auto max-w-lg px-4 py-16">
        <Card>
          <EmptyState
            icon={<SearchIcon className="size-6" />}
            title="We could not find that bundle"
            detail="It may have been removed or renamed. Pick another from the shop."
            action={
              <Link to={shopPath('/shop')}>
                <Button>Back to shop</Button>
              </Link>
            }
          />
        </Card>
      </div>
    )
  }

  // The seller is whoever's link the buyer arrived through. An agent shopping
  // in their own store sells to themselves, which nets them down to cost.
  const effectiveSeller = sellerCode ?? (session?.role === 'agent' ? session.referralCode : null)
  const price = retailPrice(product, effectiveSeller)
  const split = previewSplit(product, effectiveSeller)
  const myShare = split.shares.find((s) => s.userId === session?.id)
  /**
   * What Paystack keeps, passed on as its own line rather than folded into the
   * listed price, see `checkoutTotal` in the pricing domain.
   *
   * Computed straight from `price`, not read off `split.processingFee`: the
   * split's other numbers come from `product.supplierCost`, which the server
   * strips for anyone who is not James (FR-6.x), a guest or customer buying
   * here would otherwise see every fee line as "-", NaN having travelled
   * through a subtraction against a field that was never sent to them.
   */
  const fee = checkoutTotal(price, paystackFeeBp)
  const total = fee.total

  const check = recipient.trim() ? checkPhone(recipient) : null

  const receiptCheck = ownNumber ? check : buyerPhone.trim() ? checkPhone(buyerPhone) : null
  // Optional. Blank is fine; a half-typed address is flagged, never silently dropped.
  const emailOk = !buyerEmail.trim() || /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(buyerEmail.trim())

  const isCustomer = session?.role === 'customer'
  /**
   * Wallets are not in use, so there is nothing to pay from but Mobile Money.
   *
   * Kept as a constant rather than deleting the branch below: the payment step is
   * the highest-stakes screen in the product, and a one-line switch is far easier
   * to review (and to reverse) than surgery on it.
   */
  const canUseWallet = false
  const meta = CATEGORY_META[product.category]
  const isChecker = product.category === 'checker'

  // The wallet is the default whenever it can cover the order, that is the
  // whole point of NFR-4.2. Derived rather than stored, so it stays correct if
  // the price or the balance changes underneath.
  const payWith = payChoice ?? (canUseWallet ? 'wallet' : 'momo')
  const walletShort = isCustomer && customerBalance < total

  const confirm = async () => {
    if (!check?.ok) return
    if (!ownNumber && !receiptCheck?.ok) return
    if (placing) return // guard the double-tap before the request even leaves

    const phone = ownNumber ? check.phone : (receiptCheck as { phone: string }).phone
    setPlacing(true)
    setFailure('')

    try {
      rememberNumber(check.phone)
      const order = await placeOrder({
        product,
        recipient: check.phone,
        buyerName: session?.name ?? 'Guest',
        buyerPhone: phone,
        ...(emailOk && buyerEmail.trim() ? { buyerEmail: buyerEmail.trim() } : {}),
        payWith,
        sellerCode: effectiveSeller,
      })
      if (order.paymentUrl) {
        // Off to Paystack to actually pay. `replace` rather than `assign` so the
        // back button does not land them on a confirm screen for an order that
        // already exists, they would place a second one.
        //
        // The reference is remembered because the return trip carries only that,
        // and the receipt has to be findable again afterwards.
        window.sessionStorage.setItem(
          'jdc.pendingOrder',
          JSON.stringify({ orderId: order.id, productId: product.id }),
        )
        window.location.replace(order.paymentUrl)
        return
      }

      setOrderId(order.id)
      setStep(3)
    } catch (caught) {
      // Nothing was charged, the server places the order and debits inside one
      // transaction. Stay on the confirm screen so the buyer can adjust and retry.
      setFailure(
        caught instanceof Error
          ? caught.message
          : 'We could not place that order. Please try again.',
      )
    } finally {
      setPlacing(false)
    }
  }

  return (
    <div className="mx-auto max-w-lg px-4 py-6 sm:py-8">
      {/* Every page needs exactly one h1. Checkout leads with the stepper
          visually, so the heading is present for assistive tech and search
          engines without competing with it on screen. */}
      <h1 className="sr-only">
        Buy {product.name}
        {product.network ? ` on ${product.network}` : ''}, checkout
      </h1>
      <button
        type="button"
        onClick={() => (step <= 1 || step === 3 ? navigate(shopPath('/shop')) : setStep(step - 1))}
        className="mb-4 -ml-1 flex items-center gap-1 rounded-lg px-1 py-1 text-sm font-semibold text-slate-500 dark:text-slate-400 hover:text-slate-800"
      >
        <ChevronLeftIcon className="size-4" />
        {step <= 1 || step === 3 ? 'Back to shop' : 'Back'}
      </button>

      <Stepper steps={STEPS} current={step} />

      {/* Bundle summary, always visible so the buyer can see what they picked */}
      <Card className="mt-5 p-4">
        <div className="flex items-start gap-3.5">
          <span
            className={cn(
              'flex size-11 shrink-0 items-center justify-center rounded-xl',
              meta.accent,
            )}
          >
            <meta.icon className="size-5.5" />
          </span>
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-slate-900 dark:text-slate-50">{product.name}</p>
            <div className="mt-1 flex flex-wrap items-center gap-2">
              <NetworkChip network={product.network} />
              <span className="text-sm text-slate-500 dark:text-slate-400">{product.validity}</span>
            </div>
          </div>
          <p className="tabular shrink-0 text-lg font-bold text-brand-800 dark:text-brand-300">{cedis(price)}</p>
        </div>
        {sellerName && sellerCode && (
          <p className="mt-3 border-t border-slate-100 dark:border-slate-800 pt-3 text-xs text-slate-500 dark:text-slate-400">
            Sold by <strong className="font-semibold text-slate-700 dark:text-slate-200">{sellerName}</strong>, an
            authorised agent.
          </p>
        )}
      </Card>

      {/* ── Step 2: recipient number (FR-4.1, FR-4.2) ── */}
      {step === 1 && (
        <Card className="mt-3 p-5">
          <Field
            label={isChecker ? 'Phone number for the voucher SMS' : 'Recipient phone number'}
            htmlFor="recipient"
            error={touched && check?.ok === false ? check.reason : undefined}
            hint={
              isChecker
                ? 'We send the serial and PIN here, and show them on screen.'
                : 'The number that will receive this bundle.'
            }
          >
            <div className="relative">
              <TextInput
                id="recipient"
                type="tel"
                inputMode="numeric"
                autoComplete="tel"
                placeholder="024 000 0000"
                value={recipient}
                invalid={touched && check?.ok === false}
                onChange={(event) => {
                  setRecipient(event.target.value)
                  setNeedsSetup(false)
                  setWrongNetwork(null)
                }}
                onBlur={() => setTouched(true)}
                className="text-lg tracking-wide"
              />
            </div>
          </Field>

          {/* A signed-in buyer typing their own number in every time is the
              common case, not the exception, one tap beats re-typing it. */}
          {session?.phone && recipient !== session.phone && (
            <button
              type="button"
              onClick={() => {
                setRecipient(session.phone)
                setNeedsSetup(false)
              }}
              className="mt-2 text-sm font-semibold text-brand-700 dark:text-brand-300 underline underline-offset-2"
            >
              Use my number ({session.phone})
            </button>
          )}

          {/* Numbers bought for before on this device, one tap each. */}
          {(() => {
            const recent = readRecentNumbers().filter((n) => n !== recipient.replace(/\s/g, '') && n !== session?.phone)
            if (recent.length === 0) return null
            return (
              <div className="mt-2 flex flex-wrap items-center gap-2">
                <span className="text-xs text-slate-500 dark:text-slate-400">Recent:</span>
                {recent.map((n) => (
                  <button
                    key={n}
                    type="button"
                    onClick={() => {
                      setRecipient(n)
                      setNeedsSetup(false)
                    }}
                    className="tabular rounded-full border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-brand-400 dark:border-slate-700 dark:text-slate-200"
                  >
                    {prettyPhone(n)}
                  </button>
                ))}
              </div>
            )
          })()}

          <Button
            block
            size="lg"
            className="mt-4"
            loading={checking}
            disabled={checking || !check?.ok}
            /* This button only advances to the confirm step, the check runs on
               the way through, and its result gates the pay button there. Nothing
               is charged between here and there. */
            onClick={() => {
              setTouched(true)
              if (!check?.ok) return

              // Ask the provider whether this number is set up yet, purely so
              // the next screen can say so before any money changes hands.
              //
              // Every path advances. Their check covers MTN only and can be
              // unavailable, and neither a "no" nor an outage is a reason to
              // refuse a sale we can hold and complete later.
              setChecking(true)
              setNeedsSetup(false)
              setNeedsRetry(false)
              setWrongNetwork(null)
              // Which network the number is really on, so a Telecel number is
              // not sold an MTN bundle. Only a definite "different network"
              // stops anything: no answer (out of credit, down, unsure) lets the
              // buyer carry on, relying on the network they chose.
              const network = api
                .checkNetwork(product.id, check.phone)
                .then((found) => (found.status === 'mismatch' ? found.network : null))
                .catch(() => null)
              void api
                .verifyRecipient(product.id, check.phone)
                .then((result) => {
                  const refused = result.checked && !result.verified
                  setNeedsSetup(refused && !result.retry)
                  setNeedsRetry(refused && Boolean(result.retry))
                })
                .catch(() => undefined)
                .then(() => network)
                .then((mismatch) => {
                  setWrongNetwork(mismatch)
                  setChecking(false)
                  if (!mismatch) setStep(2)
                })
            }}
          >
            Continue
          </Button>

          {wrongNetwork && (
            <Callout tone="danger" className="mt-3" icon={<AlertIcon className="size-4" />}>
              That number is on {wrongNetwork}, but this is {product.network ? `an ${product.network}` : 'a different network'}{' '}
              bundle. It would not arrive. Pick a {wrongNetwork} bundle instead, or check the number.{' '}
              <Link to={shopPath('/')} className="font-semibold underline">
                Choose a bundle
              </Link>
            </Callout>
          )}

          {!session && (
            <p className="mt-3 text-center text-sm text-slate-500 dark:text-slate-400">
              No account needed. Pay with Mobile Money and we deliver straight away.
            </p>
          )}
        </Card>
      )}

      {/* ── Step 3: confirm. The highest-stakes screen in the product. ── */}
      {step === 2 && check?.ok && (
        <Card className="mt-3 p-5">
          <p className="text-sm font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase">
            Check this carefully
          </p>

          <div className="mt-3 rounded-xl border-2 border-brand-200 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/40 p-4 text-center">
            <p className="text-sm text-brand-900 dark:text-brand-200">Sending to</p>
            <p className="tabular mt-1 text-2xl font-bold tracking-wide text-brand-900 dark:text-brand-200">
              {prettyPhone(check.phone)}
            </p>
            <div className="mt-2 flex justify-center">
              <NetworkChip network={product.network} />
            </div>
          </div>

          <Callout tone="warning" className="mt-3" icon={<AlertIcon className="size-4" />}>
            Bundles sent to a wrong number cannot be recovered. Confirm the digits above before you
            continue.
          </Callout>

          {/* Said before they pay, not after.
              A first purchase to a number needs a one-time setup with the
              delivery partner, and it is not instant. Nobody should find that
              out from a receipt, but it is also not a reason to stop them, so
              it sits here as something to know, with the refund promise
              attached. */}
          {needsRetry && (
            <Callout tone="warning" className="mt-3" title="We could not check this number just now" icon={<ClockIcon className="size-4" />}>
              Our delivery partner did not answer when we asked about {prettyPhone(check.phone)}. Nothing has been
              charged. Go back and try again in a minute.
            </Callout>
          )}
          {needsSetup && (
            <Callout
              tone="warning"
              className="mt-3"
              title="We cannot send to this number yet"
              icon={<ClockIcon className="size-4" />}
            >
              {prettyPhone(check.phone)} has to be set up with our delivery partner before a bundle
              can reach it, and that has not happened yet. We have passed the number on to be added,
              it usually takes a few hours.
              <span className="mt-1.5 block font-semibold">
                Nothing has been charged. Try again later, or use a number that has bought before.
              </span>
            </Callout>
          )}

          {/* Where the receipt goes. Defaults to the recipient so most buyers
              never touch this, it keeps the flow inside its step budget. */}
          <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-4">
            <button
              type="button"
              onClick={() => setOwnNumber(!ownNumber)}
              className="flex w-full items-start gap-3 text-left"
            >
              <span
                className={cn(
                  'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors',
                  ownNumber ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-600',
                )}
                role="checkbox"
                aria-checked={ownNumber}
              >
                {ownNumber && <CheckIcon className="size-3.5" strokeWidth={3} />}
              </span>
              <span className="text-sm text-slate-600 dark:text-slate-300">Send my receipt to this same number</span>
            </button>

            {!ownNumber && (
              <Field
                label="Your number for the receipt"
                htmlFor="buyer-phone"
                className="mt-3"
                error={
                  buyerPhone.trim() && receiptCheck?.ok === false ? receiptCheck.reason : undefined
                }
              >
                <TextInput
                  id="buyer-phone"
                  type="tel"
                  inputMode="numeric"
                  placeholder="024 000 0000"
                  value={buyerPhone}
                  invalid={Boolean(buyerPhone.trim() && receiptCheck?.ok === false)}
                  onChange={(event) => setBuyerPhone(event.target.value)}
                />
              </Field>
            )}
          </div>

          {/* Optional email for the three order notices */}
          <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-4">
            <Field
              label="Email (optional)"
              htmlFor="buyer-email"
              hint="We will email you three things only: order received, delivered, and a refund if one is sent. Nothing else."
              error={!emailOk ? 'That email does not look right.' : undefined}
            >
              <TextInput
                id="buyer-email"
                type="email"
                inputMode="email"
                autoComplete="email"
                placeholder="you@example.com"
                value={buyerEmail}
                invalid={!emailOk}
                onChange={(event) => setBuyerEmail(event.target.value)}
              />
            </Field>
          </div>

          {/* Payment method */}
          <div className="mt-4 border-t border-slate-100 dark:border-slate-800 pt-4">
            <p className="mb-2 text-sm font-medium text-slate-700 dark:text-slate-200">How would you like to pay?</p>
            <div className="space-y-2">
              {isCustomer && (
                <PayOption
                  selected={payWith === 'wallet'}
                  disabled={!canUseWallet}
                  onSelect={() => setPayChoice('wallet')}
                  icon={<WalletIcon className="size-4.5" />}
                  title="From my wallet"
                  detail={
                    canUseWallet
                      ? `Balance ${cedis(customerBalance)}, no Mobile Money prompt.`
                      : `Balance ${cedis(customerBalance)}, you need ${cedis(total - customerBalance)} more.`
                  }
                />
              )}
              <PayOption
                selected={payWith === 'momo'}
                onSelect={() => setPayChoice('momo')}
                icon={<ShieldIcon className="size-4.5" />}
                title="Mobile Money"
                detail="You will get a prompt on your phone. Handled by Paystack."
              />
            </div>
          </div>

          <dl className="mt-4 space-y-2.5 border-t border-slate-100 dark:border-slate-800 pt-4 text-sm">
            <Line label="Product" value={product.name} />
            <Line label="Bundle price" value={cedis(price)} />
            {/* Shown as its own line rather than folded into the price, so a
                buyer can see exactly what it costs, see `checkoutTotal`. */}
            <Line label="Processing fee" value={cedis(fee.processingFee)} />
            <Line label="You pay" value={cedis(total)} strong />
            {payWith === 'wallet' && (
              <Line label="Wallet after" value={cedis(customerBalance - total)} />
            )}
            {/* An agent buying through their own shop gets their margin back. */}
            {myShare && myShare.margin > 0 && (
              <Line
                label="Comes back to you as earnings"
                value={cedis(myShare.margin, { sign: true })}
                tone="brand"
              />
            )}
            {myShare && myShare.margin > 0 && (
              <Line label="Your net cost" value={cedis(total - myShare.margin)} strong />
            )}
          </dl>

          {/* FR-2.5 + NFR-4.3, the wallet cannot cover this, said plainly, with
              both ways forward rather than a dead end. */}
          {walletShort && (
            <Callout
              tone="warning"
              className="mt-4"
              title="Your wallet cannot cover this"
              icon={<AlertIcon className="size-4" />}
            >
              You have {cedis(customerBalance)} and need {cedis(total - customerBalance)} more. Pay
              the difference with Mobile Money below.
            </Callout>
          )}

          {/* The order was refused before any money moved, an empty wallet, or a
              bundle that went off sale while this screen was open. */}
          {failure && (
            <Callout tone="danger" className="mt-4" icon={<AlertIcon className="size-4" />}>
              {failure}
            </Callout>
          )}

          <div className="mt-4 space-y-2">
            {/* The one highest-emphasis action in the whole product. */}
            <Button
              block
              size="lg"
              variant="cta"
              loading={placing}
              /* `needsSetup` blocks this now. The server refuses the order for an
                 unapproved number, so letting the button through would take the
                 customer to a Mobile Money prompt and then a refusal, the worst
                 possible order of events. Better to stop here, where nothing has
                 been asked of them yet. */
              disabled={placing || needsSetup || needsRetry || (!ownNumber && !receiptCheck?.ok)}
              onClick={() => void confirm()}
            >
              Confirm and pay {cedis(total)}
            </Button>
            <Button block variant="ghost" disabled={placing} onClick={() => setStep(1)}>
              Change number
            </Button>
            <p className="pt-1 text-center text-xs text-slate-500 dark:text-slate-400">
              By paying you agree to our{' '}
              <Link to={shopPath('/terms')} target="_blank" className="font-semibold underline">
                Terms
              </Link>
              ,{' '}
              <Link to={shopPath('/refunds')} target="_blank" className="font-semibold underline">
                Refund Policy
              </Link>{' '}
              and{' '}
              <Link to={shopPath('/privacy')} target="_blank" className="font-semibold underline">
                Privacy Policy
              </Link>
              .
            </p>
          </div>

          {/* The whole split for an admin; an agent sees only their own price and profit. */}
          {session && session.role !== 'customer' && (
            <SplitBreakdown split={split} salePrice={total} youId={session.id} everything={isAdmin(session.role)} />
          )}
        </Card>
      )}

      {/* ── Step 4: result (FR-4.4, FR-4.5, FR-4.7, FR-2.7) ── */}
      {step === 3 && placed && (
        <OrderReceipt
          placed={placed}
          sellerName={sellerName}
          signedIn={Boolean(session)}
          sessionUserId={session?.id ?? null}
          customerBalance={customerBalance}
          shopTo={shopPath('/shop')}
          trackTo={shopPath('/track')}
          onRetry={() => {
            setOrderId(null)
            setStep(2)
          }}
        />
      )}
    </div>
  )
}

/**
 * The receipt for a placed order, driven entirely by the order itself, not
 * by the shop's catalogue. The catalogue only lists bundles from whichever
 * provider is routed *now*, so after a provider switch a customer returning
 * from Paystack (or reopening their link) for an order bought from the
 * previous provider would otherwise land on "We could not find that bundle"
 * instead of their own order. Earnings shown come from the order's own split,
 * frozen at sale time, not a fresh preview at today's prices. `onRetry` is
 * only offered when the bundle can still be bought.
 */
function OrderReceipt({
  placed,
  sellerName,
  signedIn,
  sessionUserId,
  customerBalance,
  shopTo,
  trackTo,
  onRetry,
}: {
  placed: Order
  sellerName: string | null
  signedIn: boolean
  sessionUserId: string | null
  customerBalance: number
  shopTo: string
  trackTo: string
  onRetry?: () => void
}) {
  const myShare = sessionUserId ? placed.split?.shares.find((s) => s.userId === sessionUserId) : undefined
  return (
    <>
      {placed.status === 'awaiting_approval' ? (
        /* A first purchase to this number.
           Said without the plumbing: the customer does not have a
           "beneficiary list", has done nothing wrong, and cannot act on any
           of it. What they need is that their money is safe, that the bundle
           is coming, and that they are not required to sit and watch. */
        <Card className="mt-3 overflow-hidden" role="status" aria-live="polite">
          <div className="p-8 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-400">
              <ClockIcon className="size-7" />
            </span>
            <p className="mt-4 font-semibold text-slate-900 dark:text-slate-50">
              We cannot send to {prettyPhone(placed.recipient)} yet
            </p>
            <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">
              This number has not been set up with our delivery partner, so this bundle cannot be
              sent to it. The order will be cancelled.
            </p>
            <p className="mt-3 text-sm font-medium text-slate-800 dark:text-slate-100">
              Your {cedis(placed.salePrice)} is safe and will be refunded to the number you paid
              from. You do not need to ask.
            </p>
            <p className="mt-3 text-sm text-slate-500 dark:text-slate-400">
              You can close this page.
            </p>
          </div>

          <dl className="space-y-2.5 border-t border-slate-100 dark:border-slate-800 p-5 text-sm">
            {sellerName && <Line label="Store" value={sellerName} />}
            {placed.network && <Line label="Network" value={placed.network} />}
            <Line label="Item" value={placed.productName} />
            <Line label="Phone" value={prettyPhone(placed.recipient)} />
            <Line label="Amount" value={cedis(placed.salePrice)} strong />
            <Line label="Status" value="Setting up number" />
            <Line label="Reference" value={placed.reference} />
          </dl>

          <div className="px-5 pb-5">
            <OrderFollowUp
              reference={placed.reference}
              buyerPhone={placed.buyerPhone}
              productName={placed.productName}
              signedIn={signedIn}
              shopTo={shopTo}
              trackTo={trackTo}
              primaryLabel="Back to shop"
            />
          </div>
        </Card>
      ) : placed.status === 'processing' || placed.status === 'pending' ? (
        /* The status flips from a provider callback, not from a click, so it
           needs announcing (WCAG 4.1.3).
           Two separate facts, said as two separate things: the payment is
           already done (that is why this screen exists at all), and the
           bundle is still on its way. Leading with a spinner and no
           confirmation read as "did my payment even go through?", this
           leads with the answer to that question first. */
        <Card className="mt-3 overflow-hidden" role="status" aria-live="polite">
          <div className="p-8 text-center">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-emerald-100 dark:bg-emerald-900/40 text-emerald-700 dark:text-emerald-400">
              <CheckIcon className="size-7" strokeWidth={2.4} />
            </span>
            <p className="mt-4 font-semibold text-slate-900 dark:text-slate-50">Payment received</p>
            <p className="mt-1.5 flex items-center justify-center gap-2 text-sm text-slate-500 dark:text-slate-400">
              <Spinner className="size-3.5 text-brand-600 dark:text-brand-300" />
              Sending your bundle now, this usually takes a few seconds.
            </p>
          </div>

          <dl className="space-y-2.5 border-t border-slate-100 dark:border-slate-800 p-5 text-sm">
            {sellerName && <Line label="Store" value={sellerName} />}
            {placed.network && <Line label="Network" value={placed.network} />}
            <Line label="Item" value={placed.productName} />
            <Line label="Phone" value={prettyPhone(placed.recipient)} />
            <Line label="Amount" value={cedis(placed.salePrice)} strong />
            <Line label="Status" value="Processing" />
            <Line label="Reference" value={placed.reference} />
          </dl>

          <div className="px-5 pb-5">
            <OrderFollowUp
              reference={placed.reference}
              buyerPhone={placed.buyerPhone}
              productName={placed.productName}
              signedIn={signedIn}
              shopTo={shopTo}
              trackTo={trackTo}
              primaryLabel="Back to shop"
            />
          </div>
        </Card>
      ) : placed.status === 'completed' ? (
        <Card className="mt-3 overflow-hidden">
          <div className="bg-brand-700 px-5 py-6 text-center text-white">
            <span className="relative mx-auto flex size-12 items-center justify-center rounded-full bg-white/15">
              <CheckIcon className="size-7" strokeWidth={2.4} />
              {/* Bursts out of the check in the current season's shape, if a holiday is on. */}
              <SeasonalCelebration />
            </span>
            <p className="mt-3 text-lg font-bold">{placed.productName} delivered</p>
            <p className="mt-0.5 text-sm text-brand-100">
              Sent to {prettyPhone(placed.recipient)}
            </p>
          </div>

          <div className="space-y-4 p-5">
            {/* FR-4.7, voucher on screen and by SMS, immediately. */}
            {placed.category === 'checker' && placed.voucher && (
              <div className="space-y-3">
                <Callout
                  tone="success"
                  title="Your voucher"
                  icon={<CertificateIcon className="size-4" />}
                >
                  Keep these safe, a checker voucher can only be used a limited number of
                  times. We have also sent them by SMS.
                </Callout>
                <CopyField label="Serial number" value={placed.voucher.serial} mono />
                <CopyField label="PIN" value={placed.voucher.pin} mono />
              </div>
            )}

            <dl className="space-y-2.5 text-sm">
              <Line label="Reference" value={placed.reference} />
              <Line label="Amount paid" value={cedis(placed.salePrice)} strong />
              <Line label="Time" value={dateTime(placed.createdAt)} />
              {myShare && myShare.margin > 0 && (
                <Line
                  label="You earned"
                  value={cedis(myShare.margin, { sign: true })}
                  tone="brand"
                />
              )}
            </dl>

            <OrderFollowUp
              reference={placed.reference}
              buyerPhone={placed.buyerPhone}
              productName={placed.productName}
              signedIn={signedIn}
              shopTo={shopTo}
              trackTo={trackTo}
              primaryLabel="Buy another"
            />
          </div>
        </Card>
      ) : placed.paymentCollected === false ? (
        /*
         * The Mobile Money charge itself never went through, declined PIN,
         * insufficient funds, the prompt timed out. Nothing was ever taken,
         * so refund language here would be a lie, and this is the single
         * most common failure in MoMo checkout, not the rare "paid but
         * delivery failed" case the other branch below is actually about.
         */
        <Card className="mt-3 overflow-hidden">
          <div className="bg-red-600 px-5 py-6 text-center text-white">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-white/15">
              <XIcon className="size-7" strokeWidth={2.4} />
            </span>
            <p className="mt-3 text-lg font-bold">That payment did not go through</p>
            <p className="mt-0.5 text-sm text-red-100">Nothing was taken from you.</p>
          </div>
          <div className="space-y-4 p-5">
            <Callout tone="info" icon={<AlertIcon className="size-4" />}>
              This can happen from a declined PIN, insufficient funds, or the Mobile Money
              prompt timing out. You can try again whenever you are ready.
            </Callout>
            <dl className="space-y-2.5 text-sm">
              <Line label="Reference" value={placed.reference} />
              <Line label="Recipient" value={prettyPhone(placed.recipient)} />
            </dl>
            <div className="flex flex-col gap-2 sm:flex-row">
              {onRetry && (
                <Button block className="flex-1" onClick={onRetry}>
                  <RefreshIcon className="size-4" /> Try again
                </Button>
              )}
              <Link to={shopTo} className="flex-1">
                <Button block variant="outline">
                  Choose another bundle
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      ) : (
        /* FR-2.7 + NFR-3.3, a visible failure, with the money already moving back. */
        <Card className="mt-3 overflow-hidden">
          <div className="bg-red-600 px-5 py-6 text-center text-white">
            <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-white/15">
              <XIcon className="size-7" strokeWidth={2.4} />
            </span>
            <p className="mt-3 text-lg font-bold">Order could not be delivered</p>
            {/* Deliberately does not name a cause. This used to read "the
                network rejected it after two attempts", which was invented
                copy: most failures never reach the network, and there is no
                retry. Claiming a specific reason we do not have sends the
                buyer chasing the wrong thing, and sent us chasing it too.
                The real reason is on the order's dispatch log, for admin. */}
            <p className="mt-0.5 text-sm text-red-100">
              {placed.refunded
                ? 'Nothing was lost, your money has been returned.'
                : 'Nothing was lost, your money is owed back to you.'}
            </p>
          </div>
          <div className="space-y-4 p-5">
            {/* Two different truths, and saying the wrong one is the problem.
                A refund is authorised by a person now, so until that happens
                the money is *owed*, not returned, and telling a customer it
                is already back when it is not is the fastest way to lose
                their trust twice. */}
            {!placed.refunded ? (
              <Callout
                tone="info"
                title="Your refund is being arranged"
                icon={<ClockIcon className="size-4" />}
              >
                {cedis(placed.salePrice)} is owed back to you and has been logged for approval.
                Refunds are checked by a person rather than sent automatically, so this usually
                takes a few hours. You do not need to ask, we will text{' '}
                <strong className="tabular font-bold">{placed.buyerPhone}</strong> when it is
                done.
              </Callout>
            ) : placed.paidWith === 'wallet' ? (
              <Callout
                tone="success"
                title="Refunded to your wallet"
                icon={<CheckIcon className="size-4" />}
              >
                {cedis(placed.salePrice)} has gone back into your wallet. Your balance is now{' '}
                {cedis(customerBalance)}. Nothing was lost.
              </Callout>
            ) : (
              <Callout
                tone="success"
                title="Your money has been sent back"
                icon={<CheckIcon className="size-4" />}
              >
                {cedis(placed.salePrice)} has been sent to{' '}
                <strong className="tabular font-bold">{placed.buyerPhone}</strong>, the same
                number you paid from. Mobile Money usually lands within a few minutes.
              </Callout>
            )}
            <dl className="space-y-2.5 text-sm">
              <Line label="Reference" value={placed.reference} />
              <Line label="Recipient" value={prettyPhone(placed.recipient)} />
              <Line
                label={placed.refunded ? 'Returned' : 'Owed back to you'}
                value={cedis(placed.salePrice)}
                strong
              />
            </dl>
            <div className="flex flex-col gap-2 sm:flex-row">
              {onRetry && (
                <Button block className="flex-1" onClick={onRetry}>
                  <RefreshIcon className="size-4" /> Try again
                </Button>
              )}
              <Link to={shopTo} className="flex-1">
                <Button block variant="outline">
                  Choose another bundle
                </Button>
              </Link>
            </div>
          </div>
        </Card>
      )}
    </>
  )
}

function PayOption({
  selected,
  disabled,
  onSelect,
  icon,
  title,
  detail,
}: {
  selected: boolean
  disabled?: boolean
  onSelect: () => void
  icon: ReactNode
  title: string
  detail: string
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      disabled={disabled}
      className={cn(
        'flex w-full items-start gap-3 rounded-xl border px-3.5 py-3 text-left transition-colors',
        selected ? 'border-brand-500 bg-brand-50 dark:bg-brand-900/40' : 'border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800',
        disabled && 'cursor-not-allowed opacity-60',
      )}
    >
      <span
        className={cn(
          'mt-0.5 flex size-5 shrink-0 items-center justify-center rounded-full border-2',
          selected ? 'border-brand-600 bg-brand-600 text-white' : 'border-slate-300 dark:border-slate-600',
        )}
      >
        {selected && <CheckIcon className="size-3" strokeWidth={3} />}
      </span>
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-50">
          {icon}
          {title}
        </span>
        <span className="mt-0.5 block text-sm text-slate-500 dark:text-slate-400">{detail}</span>
      </span>
    </button>
  )
}

/**
 * Where the sale's money goes. FR-5.8.
 *
 * An admin sees every line. An agent sees only their own: what they pay for
 * the bundle and what they keep, never the supplier's cost, the platform's
 * margin or another agent's cut.
 */
function SplitBreakdown({
  split,
  salePrice,
  youId,
  everything,
}: {
  split: OrderSplit
  salePrice: number
  youId: string
  everything: boolean
}) {
  if (!everything) {
    const own = split.shares.find((share) => share.userId === youId)
    if (!own) return null
    return (
      <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3.5">
        <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase">
          <TrendUpIcon className="size-3.5" /> Your part of this {cedis(salePrice)}
        </p>
        <ul className="mt-2.5 space-y-1.5 text-sm">
          {own.paid > 0 && (
            <li className="flex items-baseline justify-between gap-3">
              <span className="text-slate-600 dark:text-slate-300">Your price for this bundle</span>
              <span className="tabular font-medium text-slate-700 dark:text-slate-200">{cedis(own.paid)}</span>
            </li>
          )}
          <li className="flex items-baseline justify-between gap-3">
            <span className="text-slate-600 dark:text-slate-300">{own.paid > 0 ? 'Your profit' : 'Your referral earning'}</span>
            <span className="tabular font-semibold text-brand-700 dark:text-brand-300">{cedis(own.margin, { sign: true })}</span>
          </li>
        </ul>
      </div>
    )
  }
  return (
    <div className="mt-4 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 p-3.5">
      <p className="flex items-center gap-1.5 text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase">
        <TrendUpIcon className="size-3.5" /> How this {cedis(salePrice)} splits
      </p>
      <ul className="mt-2.5 space-y-1.5 text-sm">
        <li className="flex items-baseline justify-between gap-3">
          <span className="text-slate-600 dark:text-slate-300">DataHub GH (supplier)</span>
          <span className="tabular font-medium text-slate-700 dark:text-slate-200">{cedis(split.supplierCost)}</span>
        </li>
        {[...split.shares]
          .sort((a, b) => a.depth - b.depth)
          .map((share) => (
            <li key={share.userId} className="flex items-baseline justify-between gap-3">
              <span className="flex min-w-0 items-center gap-1.5">
                <span className="truncate text-slate-600 dark:text-slate-300">{share.name}</span>
                {share.userId === youId && <Badge tone="brand">you</Badge>}
                {share.role === 'admin' && <Badge tone="neutral">platform</Badge>}
              </span>
              <span
                className={cn(
                  'tabular font-semibold',
                  share.userId === youId ? 'text-brand-700 dark:text-brand-300' : 'text-slate-700 dark:text-slate-200',
                )}
              >
                {cedis(share.margin, { sign: true })}
              </span>
            </li>
          ))}
        {/* Neither a cost nor anyone's margin, the buyer's own surcharge,
            passed straight to Paystack. Listed so the shares above still add
            up to the full amount charged. */}
        <li className="flex items-baseline justify-between gap-3">
          <span className="text-slate-600 dark:text-slate-300">Paystack (processing fee)</span>
          <span className="tabular font-medium text-slate-700 dark:text-slate-200">
            {cedis(split.processingFee)}
          </span>
        </li>
      </ul>
    </div>
  )
}

/**
 * How to find this order again, on every result card where the order went
 * through: in flight, waiting on a number's setup, or delivered. It matters
 * most *before* delivery, that is when someone closes the page and wants to
 * check back, yet it used to only appear once the bundle had already landed.
 * A guest has no order history, so the reference is their only handle on
 * the purchase; a signed-in buyer goes to their own orders list instead.
 */
function OrderFollowUp({
  reference,
  buyerPhone,
  productName,
  signedIn,
  shopTo,
  trackTo,
  primaryLabel,
}: {
  reference: string
  buyerPhone: string
  productName: string
  signedIn: boolean
  shopTo: string
  trackTo: string
  primaryLabel: string
}) {
  const [copied, setCopied] = useState(false)
  // This device's own tracking link carries the phone number too, so it opens
  // straight on the order. A shared link carries only the reference: whoever
  // receives it still needs the number, which keeps the order private.
  const ownTrack = `${trackTo}?ref=${encodeURIComponent(reference)}&phone=${encodeURIComponent(buyerPhone)}`
  const sharedTrack = `${window.location.origin}${trackTo}?ref=${encodeURIComponent(reference)}`
  const shareText = `My ${productName} order: ${reference}. Track it here: ${sharedTrack}`

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(reference)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1500)
    } catch {
      // Older browsers: the reference is on screen to copy by hand.
    }
  }

  return (
    <div className="space-y-4">
      {!signedIn && (
        <Callout tone="info" title="Keep your reference">
          Save <strong className="font-mono font-bold">{reference}</strong>. With it and your phone
          number you can look this order up any time on the{' '}
          <Link to={ownTrack} className="font-semibold underline">
            tracking page
          </Link>
          .
        </Callout>
      )}
      <div className="flex flex-col gap-2 sm:flex-row">
        <Button variant="outline" block className="sm:flex-1" onClick={() => void copy()}>
          {copied ? <CheckIcon className="size-4" /> : <CopyIcon className="size-4" />} {copied ? 'Copied' : 'Copy reference'}
        </Button>
        <a
          href={`https://wa.me/?text=${encodeURIComponent(shareText)}`}
          target="_blank"
          rel="noopener noreferrer"
          className="sm:flex-1"
        >
          <Button variant="whatsapp" block>
            <WhatsAppIcon className="size-4" /> Share on WhatsApp
          </Button>
        </a>
      </div>
      <div className="flex flex-col gap-2 sm:flex-row">
        <Link to={shopTo} className="flex-1">
          <Button block>{primaryLabel}</Button>
        </Link>
        <Link to={signedIn ? '/app/orders' : ownTrack} className="flex-1">
          <Button block variant="outline">
            <ReceiptIcon className="size-4" /> {signedIn ? 'My orders' : 'Track order'}
          </Button>
        </Link>
      </div>
    </div>
  )
}

function Line({
  label,
  value,
  strong,
  tone,
}: {
  label: string
  value: string
  strong?: boolean
  tone?: 'danger' | 'brand'
}) {
  return (
    <div className="flex items-baseline justify-between gap-4">
      <dt className="text-slate-500 dark:text-slate-400">{label}</dt>
      <dd
        className={cn(
          'tabular text-right',
          strong ? 'font-bold text-slate-900 dark:text-slate-50' : 'font-medium text-slate-700 dark:text-slate-200',
          tone === 'danger' && 'font-bold text-red-600 dark:text-red-400',
          tone === 'brand' && 'font-bold text-brand-700 dark:text-brand-300',
        )}
      >
        {value}
      </dd>
    </div>
  )
}
