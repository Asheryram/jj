import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  type ButtonHTMLAttributes,
  type InputHTMLAttributes,
  type ReactNode,
  type SelectHTMLAttributes,
  type TextareaHTMLAttributes,
} from 'react'
import type { Network, OrderStatus } from '../data/types'
import { NETWORK_STYLES } from '../lib/networks'
import { CheckIcon, ChevronLeftIcon, ClockIcon, CopyIcon, XIcon, AlertIcon, HelpIcon } from './icons'
import { supplierName, type SupplierCode } from '../lib/suppliers'

export function cn(...parts: (string | false | null | undefined)[]): string {
  return parts.filter(Boolean).join(' ')
}

// ─── Button ─────────────────────────────────────────────────────────────────

type ButtonVariant =
  | 'primary'
  | 'cta'
  | 'secondary'
  | 'outline'
  | 'ghost'
  | 'danger'
  | 'onBrand'
  | 'onBrandOutline'
  | 'whatsapp'
type ButtonSize = 'sm' | 'md' | 'lg'

/**
 * Variants own their colours outright. Overriding a colour through `className`
 * does not reliably win, two utilities of the same kind are resolved by CSS
 * source order, not by the order they appear in the attribute, so anything
 * that needs different colours gets a variant here instead.
 */
const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: 'bg-brand-700 text-white hover:bg-brand-800 active:bg-brand-900 shadow-sm',
  /**
   * Golden Yellow, for the single highest-emphasis action on a screen.
   * The text is deep blue, never white, #FFC107 behind white text fails AA
   * badly (1.9:1), behind brand-900 it passes at 6.4:1.
   */
  // Self-contained colour blocks: the fill and its required text colour
  // (see the comment above) don't depend on the page around them, so neither
  // gets a dark: override.
  cta: 'bg-accent-500 text-brand-900 hover:bg-accent-400 active:bg-accent-600 shadow-sm',
  secondary: 'bg-brand-50 dark:bg-brand-900/40 text-brand-800 dark:text-brand-300 hover:bg-brand-100 border border-brand-100 dark:border-brand-800',
  outline: 'bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 border border-slate-300 dark:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800',
  ghost: 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800',
  danger: 'bg-red-600 text-white hover:bg-red-700',
  // For use on top of a brand-coloured surface, which is the same blue in
  // both themes, so this stays plain white-on-blue rather than following
  // the page theme.
  onBrand: 'bg-white text-brand-800 hover:bg-brand-50 shadow-sm',
  onBrandOutline: 'border border-white/30 bg-white/10 text-white hover:bg-white/20',
  whatsapp: 'bg-[#25D366] text-white hover:bg-[#1eb959] shadow-sm',
}

// Minimum 44px tall at md and above, thumb-sized, per NFR-4.1.
const BUTTON_SIZES: Record<ButtonSize, string> = {
  sm: 'h-9 px-3 text-sm rounded-lg gap-1.5',
  md: 'h-11 px-4 text-[15px] rounded-xl gap-2',
  lg: 'h-13 px-6 text-base rounded-xl gap-2',
}

interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: ButtonVariant
  size?: ButtonSize
  block?: boolean
  loading?: boolean
}

export function Button({
  variant = 'primary',
  size = 'md',
  block,
  loading,
  className,
  children,
  disabled,
  ...rest
}: ButtonProps) {
  return (
    <button
      type="button"
      disabled={disabled || loading}
      className={cn(
        'inline-flex items-center justify-center font-semibold whitespace-nowrap transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-50',
        BUTTON_VARIANTS[variant],
        BUTTON_SIZES[size],
        block && 'w-full',
        className,
      )}
      {...rest}
    >
      {loading && <Spinner className="size-4" />}
      {children}
    </button>
  )
}

export function Spinner({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={cn('animate-spin', className)} aria-hidden="true">
      <circle cx="12" cy="12" r="9" stroke="currentColor" strokeWidth="3" opacity="0.25" fill="none" />
      <path
        d="M21 12a9 9 0 0 0-9-9"
        stroke="currentColor"
        strokeWidth="3"
        strokeLinecap="round"
        fill="none"
      />
    </svg>
  )
}

// ─── Surfaces ───────────────────────────────────────────────────────────────

const CARD_TONES = {
  default: 'border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900',
  /** Filled Deep Blue, for a figure that should read as the headline on a page. */
  brand: 'border-brand-800 bg-brand-700 text-white',
} as const

export function Card({
  className,
  children,
  as: As = 'div',
  tone = 'default',
  role,
  'aria-live': ariaLive,
  'aria-label': ariaLabel,
}: {
  className?: string
  children: ReactNode
  as?: 'div' | 'section' | 'li'
  /**
   * Use this rather than passing `bg-*` through `className`. Two utilities of the
   * same kind are resolved by CSS source order, not by attribute order, so an
   * override there can silently lose to the base class, which is how a filled
   * card ends up as white text on a white background.
   */
  tone?: keyof typeof CARD_TONES
  /** Allows a card to double as a status region when its content updates itself. */
  role?: string
  'aria-live'?: 'off' | 'polite' | 'assertive'
  'aria-label'?: string
}) {
  return (
    <As
      role={role}
      aria-live={ariaLive}
      aria-label={ariaLabel}
      className={cn(
        // `min-w-0`: a grid or flex item defaults to `min-width: auto`, so a
        // card holding a wide table (TableWrap's own `min-w-[36rem]`) refused
        // to shrink below that width even in a single mobile-width column,
        // dragging the whole grid track (and the page) wider than the
        // viewport. Harmless outside a grid/flex context.
        'min-w-0 rounded-2xl border shadow-[0_1px_2px_rgba(15,23,42,0.04)]',
        CARD_TONES[tone],
        className,
      )}
    >
      {children}
    </As>
  )
}

/**
 * A small "?" affordance for "what does this chart actually show and how do
 * I read it", set apart from a card's `subtitle` (always-visible prose,
 * usually about scope: what range, what filter) because a chart-reading
 * explanation is longer and only needed occasionally, not something to force
 * everyone to read past every time. Hover reveals it with a mouse; a tap
 * opens it where there's no hover to rely on, closing again on a tap
 * anywhere outside it or on Escape.
 *
 * `onClick` only ever opens, never toggles: a real mouse click fires a
 * `mouseenter` first (which already opened it via hover), so a toggling
 * click would immediately flip it straight back closed, the tooltip would
 * never actually appear for a mouse user who both hovers and clicks.
 *
 * The bubble is centred (`inset-x-0 mx-auto`) against the nearest `relative`
 * ancestor, not against this icon's own position, on purpose: the icon sits
 * wherever the title text ends, which varies card to card, and a bubble
 * anchored to the icon itself would run off either edge of a narrow card
 * depending on the title's length. `CardHead` supplies that `relative`
 * ancestor; a caller reusing this elsewhere needs to do the same.
 */
export function HelpTooltip({ text }: { text: string }) {
  const [open, setOpen] = useState(false)
  const ref = useRef<HTMLSpanElement>(null)

  useEffect(() => {
    if (!open) return
    const onPointerDown = (event: PointerEvent) => {
      if (ref.current && !ref.current.contains(event.target as Node)) setOpen(false)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [open])

  return (
    <span ref={ref} className="inline-flex shrink-0" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        onClick={() => setOpen(true)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') setOpen(false)
        }}
        aria-label="What this shows"
        aria-expanded={open}
        className="rounded-full text-slate-400 hover:text-slate-600 dark:text-slate-500 dark:hover:text-slate-300"
      >
        <HelpIcon className="size-4" />
      </button>
      {open && (
        <span
          role="tooltip"
          className="absolute inset-x-0 top-full z-20 mx-auto mt-1.5 w-64 max-w-[calc(100%-1.5rem)] rounded-lg bg-slate-900 p-2.5 text-xs font-normal text-white shadow-lg dark:bg-slate-700"
        >
          {text}
        </span>
      )}
    </span>
  )
}

export function CardHead({
  title,
  subtitle,
  action,
  tooltip,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
  /** "How do I read this chart", shown via `HelpTooltip` next to the title. */
  tooltip?: string
}) {
  return (
    <div className="flex items-start justify-between gap-3 border-b border-slate-100 dark:border-slate-800 px-4 py-3.5 sm:px-5">
      {/* `relative`: the positioning ancestor `HelpTooltip`'s bubble centres
          against, see that component's own comment. */}
      <div className="relative min-w-0">
        <h2 className="flex min-w-0 items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-50">
          <span className="truncate">{title}</span>
          {tooltip && <HelpTooltip text={tooltip} />}
        </h2>
        {subtitle && <p className="mt-0.5 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

export function PageHead({
  title,
  subtitle,
  action,
}: {
  title: string
  subtitle?: string
  action?: ReactNode
}) {
  return (
    <div className="mb-5 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:text-2xl">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">{subtitle}</p>}
      </div>
      {action}
    </div>
  )
}

// ─── Badges ─────────────────────────────────────────────────────────────────

type BadgeTone =
  | 'neutral'
  | 'success'
  | 'warning'
  | 'danger'
  | 'info'
  | 'brand'
  | 'accent'
  | 'onBrand'

const BADGE_TONES: Record<BadgeTone, string> = {
  neutral: 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200',
  success: 'bg-emerald-100 dark:bg-emerald-900/40 text-emerald-800 dark:text-emerald-300',
  warning: 'bg-amber-100 dark:bg-amber-900/40 text-amber-900 dark:text-amber-300',
  danger: 'bg-red-100 dark:bg-red-900/40 text-red-800 dark:text-red-300',
  info: 'bg-sky-100 dark:bg-sky-900/40 text-sky-800 dark:text-sky-300',
  brand: 'bg-brand-100 dark:bg-brand-900/40 text-brand-800 dark:text-brand-300',
  // Golden Yellow, self-contained like the `cta` button above, the fill and
  // its required deep-blue text stay the same in both themes.
  accent: 'bg-accent-500 text-brand-900',
  /** For sitting on top of a filled Deep Blue surface. */
  onBrand: 'bg-white/15 text-white',
}

/**
 * Whether the buyer's order emails went out. Nothing for an order with no
 * address, so the many orders without one stay uncluttered.
 */
export function EmailBadge({ status, className }: { status?: 'none' | 'pending' | 'sent' | 'failed'; className?: string }) {
  if (!status || status === 'none') return null
  const label = { pending: 'Email queued', sent: 'Email sent', failed: 'Email failed' }[status]
  const tone: BadgeTone = status === 'failed' ? 'danger' : status === 'sent' ? 'success' : 'neutral'
  return (
    <Badge tone={tone} className={className}>
      ✉ {label}
    </Badge>
  )
}

export function Badge({
  tone = 'neutral',
  children,
  className,
}: {
  tone?: BadgeTone
  children: ReactNode
  className?: string
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        BADGE_TONES[tone],
        className,
      )}
    >
      {children}
    </span>
  )
}

/** FR-4.4, status carries an icon as well as colour, so it is not colour-only. */
export function StatusBadge({ status }: { status: OrderStatus }) {
  if (status === 'completed') {
    return (
      <Badge tone="success">
        <CheckIcon className="size-3.5" /> Completed
      </Badge>
    )
  }
  if (status === 'failed') {
    return (
      <Badge tone="danger">
        <XIcon className="size-3.5" /> Failed
      </Badge>
    )
  }
  if (status === 'processing') {
    return (
      <Badge tone="info">
        <Spinner className="size-3.5" /> Being delivered
      </Badge>
    )
  }
  if (status === 'awaiting_approval') {
    // Deliberately not "Failed" and not "Processing". The money is held and the
    // bundle is still coming, but nothing is in flight at the provider, and an
    // admin scanning this column needs to see that difference at a glance.
    return (
      <Badge tone="warning">
        <ClockIcon className="size-3.5" /> Setting up number
      </Badge>
    )
  }
  if (status === 'awaiting_payment') {
    // Not "Pending": nothing has been paid, so there is nothing to send yet. An
    // admin reading "Pending" here took an unfinished checkout for a stuck order.
    return (
      <Badge tone="neutral">
        <ClockIcon className="size-3.5" /> Awaiting payment
      </Badge>
    )
  }
  return (
    <Badge tone="warning">
      <ClockIcon className="size-3.5" /> Pending
    </Badge>
  )
}

export function NetworkChip({ network, className }: { network: Network | null; className?: string }) {
  if (!network) {
    return (
      <Badge tone="neutral" className={className}>
        All networks
      </Badge>
    )
  }
  const style = NETWORK_STYLES[network]
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-semibold whitespace-nowrap',
        style.chip,
        className,
      )}
    >
      <span className={cn('size-1.5 rounded-full', style.dot)} />
      {style.label}
    </span>
  )
}

/** Admin-only: which actual supplier a bundle went to, DataHub or GMPL, now that both are live. */
export function ProviderChip({ provider, className }: { provider: SupplierCode; className?: string }) {
  return (
    <Badge tone={provider === 'datahub-gh' ? 'neutral' : 'info'} className={className}>
      {supplierName(provider)}
    </Badge>
  )
}

// ─── Form controls ──────────────────────────────────────────────────────────

/**
 * Carries a Field's hint/error ids down to whatever control sits inside it,
 * however deeply it is wrapped.
 */
const FieldContext = createContext<{ describedBy?: string; invalid: boolean }>({
  invalid: false,
})

/**
 * A labelled form control.
 *
 * The hint and error are wired to the input with `aria-describedby`, and the
 * error also sets `aria-invalid`, so a screen reader announces *why* a field is
 * wrong when focus lands on it, not just that something failed somewhere on the
 * page. The error carries `role="alert"` so it is also read out the moment it
 * appears. Rendering red text alone would leave both groups of users guessing.
 */
export function Field({
  label,
  hint,
  error,
  htmlFor,
  children,
  className,
}: {
  label: string
  hint?: string
  error?: string
  htmlFor?: string
  children: ReactNode
  className?: string
}) {
  const errorId = htmlFor ? `${htmlFor}-error` : undefined
  const hintId = htmlFor ? `${htmlFor}-hint` : undefined
  const describedBy = error ? errorId : hint ? hintId : undefined

  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-sm font-medium text-slate-700 dark:text-slate-200">
        {label}
      </label>
      {/* Passed by context rather than cloned onto the child: the control is
          often wrapped (a currency prefix, an inline network chip), and cloning
          would decorate the wrapper instead of the input. */}
      <FieldContext.Provider value={{ describedBy, invalid: Boolean(error) }}>
        {children}
      </FieldContext.Provider>
      {error ? (
        <p id={errorId} role="alert" className="flex items-start gap-1.5 text-sm text-red-600 dark:text-red-400">
          <AlertIcon className="mt-0.5 size-4 shrink-0" />
          <span>{error}</span>
        </p>
      ) : hint ? (
        <p id={hintId} className="text-sm text-slate-500 dark:text-slate-400">
          {hint}
        </p>
      ) : null}
    </div>
  )
}

const CONTROL_BASE =
  'w-full rounded-xl border bg-white dark:bg-slate-900 px-3.5 text-[15px] text-slate-900 dark:text-slate-50 placeholder:text-slate-500/90 transition-colors focus:outline-none'

export function TextInput({
  invalid,
  className,
  ...rest
}: InputHTMLAttributes<HTMLInputElement> & { invalid?: boolean }) {
  const field = useContext(FieldContext)
  const isInvalid = invalid ?? field.invalid
  return (
    <input
      aria-invalid={isInvalid || undefined}
      aria-describedby={rest['aria-describedby'] ?? field.describedBy}
      className={cn(
        CONTROL_BASE,
        'h-11',
        isInvalid
          ? 'border-red-400 focus:border-red-500 focus:ring-2 focus:ring-red-100'
          : 'border-slate-300 dark:border-slate-600 focus:border-brand-500 focus:ring-2 focus:ring-brand-100',
        className,
      )}
      {...rest}
    />
  )
}

export function Textarea({
  invalid,
  className,
  rows = 4,
  ...rest
}: TextareaHTMLAttributes<HTMLTextAreaElement> & { invalid?: boolean }) {
  const field = useContext(FieldContext)
  const isInvalid = invalid ?? field.invalid
  return (
    <textarea
      rows={rows}
      aria-invalid={isInvalid || undefined}
      aria-describedby={rest['aria-describedby'] ?? field.describedBy}
      className={cn(
        CONTROL_BASE,
        'h-auto py-2.5 resize-y',
        isInvalid
          ? 'border-red-400 focus:border-red-500 focus:ring-2 focus:ring-red-100'
          : 'border-slate-300 dark:border-slate-600 focus:border-brand-500 focus:ring-2 focus:ring-brand-100',
        className,
      )}
      {...rest}
    />
  )
}

export function Select({
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement>) {
  const field = useContext(FieldContext)
  return (
    <select
      aria-invalid={field.invalid || undefined}
      aria-describedby={rest['aria-describedby'] ?? field.describedBy}
      className={cn(
        CONTROL_BASE,
        'h-11 appearance-none border-slate-300 dark:border-slate-600 pr-9 focus:border-brand-500 focus:ring-2 focus:ring-brand-100',
        'bg-[url("data:image/svg+xml;charset=utf-8,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' viewBox=\'0 0 24 24\' fill=\'none\' stroke=\'%2364748b\' stroke-width=\'2\' stroke-linecap=\'round\'%3E%3Cpath d=\'M6 9.5 12 15.5 18 9.5\'/%3E%3C/svg%3E")] bg-[length:18px] bg-[right_0.75rem_center] bg-no-repeat',
        className,
      )}
      {...rest}
    >
      {children}
    </select>
  )
}

export function Toggle({
  checked,
  onChange,
  label,
  id,
  disabled,
}: {
  checked: boolean
  onChange: (next: boolean) => void
  label: string
  id: string
  disabled?: boolean
}) {
  return (
    <button
      type="button"
      role="switch"
      id={id}
      aria-checked={checked}
      aria-label={label}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cn(
        'relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600',
      )}
    >
      <span
        className={cn(
          'inline-block size-5 rounded-full bg-white dark:bg-slate-200 shadow transition-transform',
          checked ? 'translate-x-5.5' : 'translate-x-0.5',
        )}
      />
    </button>
  )
}

export function Segmented<T extends string>({
  options,
  value,
  onChange,
  className,
}: {
  options: { value: T; label: string }[]
  value: T
  onChange: (next: T) => void
  className?: string
}) {
  return (
    // A segmented control with enough options (a status filter, say) can run
    // wider than a phone screen has room for. `max-w-full` stops it pushing
    // the page itself wider than the viewport, and `overflow-x-auto` lets
    // the control scroll sideways within its own bounds instead, same
    // pattern as a mobile tab bar.
    <div className={cn('inline-block max-w-full overflow-x-auto align-top', className)}>
      <div className="inline-flex rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-100 dark:bg-slate-800 p-1">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            onClick={() => onChange(option.value)}
            aria-pressed={value === option.value}
            className={cn(
              'shrink-0 whitespace-nowrap rounded-lg px-3 py-1.5 text-sm font-semibold transition-colors',
              value === option.value
                ? 'bg-white dark:bg-slate-600 text-brand-800 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-50',
            )}
          >
            {option.label}
          </button>
        ))}
      </div>
    </div>
  )
}

// ─── Modal ──────────────────────────────────────────────────────────────────

export function Modal({
  open,
  onClose,
  title,
  children,
  footer,
  dismissable = true,
  /**
   * Every modal defaults to the same stacking layer, so whichever happens to
   * mount later in the DOM paints on top of an earlier one, hiding its
   * buttons behind an invisible click-blocker with no visual sign anything
   * is wrong. Raise this only for a modal that must always win that contest,
   * such as the unread-announcements dialog over a page's own popup.
   */
  zIndex = 50,
  onBack,
}: {
  open: boolean
  onClose: () => void
  /** A small "Back" before the title, for a form reached from a chooser: returns to it. */
  onBack?: () => void
  title: string
  children: ReactNode
  footer?: ReactNode
  /**
   * False while something is genuinely in flight with nothing sensible to do
   * if it were interrupted (`Wallet.tsx`'s "Opening Paystack…" stage is the
   * first case), hides the close button and ignores the backdrop and
   * Escape, rather than leaving them visibly clickable but silently inert,
   * which reads as a frozen app.
   */
  dismissable?: boolean
  zIndex?: number
}) {
  const dialogRef = useRef<HTMLDivElement>(null)
  const titleId = useRef(`dialog-${Math.random().toString(36).slice(2, 8)}`).current

  // `onClose` is passed fresh on every render by nearly every caller (an inline
  // arrow function). Keeping it out of the effect below, read through this ref
  // instead, means typing into a field inside the dialog (which re-renders the
  // parent on every keystroke) can't re-trigger the effect. It used to: the
  // effect depended on `onClose` directly, so each keystroke re-ran the
  // "move focus inside" step and stole focus back onto the first focusable
  // element (often a button before the input), blurring the field and, on a
  // phone, dismissing the keyboard after every character.
  const onCloseRef = useRef(onClose)
  onCloseRef.current = onClose
  const dismissableRef = useRef(dismissable)
  dismissableRef.current = dismissable

  useEffect(() => {
    if (!open) return

    // Remember where focus was so it can be handed back on close (WCAG 2.4.3).
    const previouslyFocused = document.activeElement as HTMLElement | null
    const focusables = () =>
      Array.from(
        dialogRef.current?.querySelectorAll<HTMLElement>(
          'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
        ) ?? [],
      ).filter((el) => el.offsetParent !== null)

    // Move focus inside, preferring the first control over the container.
    const first = focusables()[0]
    if (first) first.focus()
    else dialogRef.current?.focus()

    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (dismissableRef.current) onCloseRef.current()
        return
      }
      if (event.key !== 'Tab') return

      // Keep Tab inside the dialog, otherwise focus escapes to the page behind,
      // which a screen-reader user cannot see has been covered.
      const items = focusables()
      if (items.length === 0) {
        event.preventDefault()
        return
      }
      const firstItem = items[0]
      const lastItem = items[items.length - 1]
      const active = document.activeElement
      if (event.shiftKey && (active === firstItem || !dialogRef.current?.contains(active))) {
        event.preventDefault()
        lastItem.focus()
      } else if (!event.shiftKey && active === lastItem) {
        event.preventDefault()
        firstItem.focus()
      }
    }

    document.addEventListener('keydown', onKey)
    document.body.style.overflow = 'hidden'
    return () => {
      document.removeEventListener('keydown', onKey)
      document.body.style.overflow = ''
      previouslyFocused?.focus?.()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open])

  if (!open) return null

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center sm:items-center" style={{ zIndex }}>
      <button
        type="button"
        aria-label="Close"
        onClick={dismissable ? onClose : undefined}
        aria-hidden={!dismissable}
        tabIndex={dismissable ? 0 : -1}
        className={cn('absolute inset-0 bg-slate-900/50 backdrop-blur-[2px]', !dismissable && 'cursor-default')}
      />
      {/* Bottom sheet on phones, centred dialog on wider screens. */}
      <div
        ref={dialogRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className="relative w-full max-w-md rounded-t-2xl bg-white dark:bg-slate-900 shadow-xl outline-none sm:rounded-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-100 dark:border-slate-800 px-4 py-3.5">
          <div className="flex min-w-0 items-center gap-1.5">
            {onBack && (
              <button
                type="button"
                onClick={onBack}
                aria-label="Back"
                className="-ml-1.5 inline-flex items-center rounded-lg p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-100"
              >
                <ChevronLeftIcon className="size-5" />
              </button>
            )}
            <h2 id={titleId} className="truncate font-semibold text-slate-900 dark:text-slate-50">
              {title}
            </h2>
          </div>
          {dismissable && (
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              // `before:-inset-1.5` widens the actual tap target to the app's
              // 44px minimum without growing the visible hover halo, see the
              // matching comment on `AdminOrders.tsx`'s `CopyIconButton`.
              className="relative -mr-1 rounded-lg p-1.5 text-slate-500 dark:text-slate-400 before:absolute before:-inset-1.5 before:content-[''] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-600 dark:hover:text-slate-300"
            >
              <XIcon className="size-5" />
            </button>
          )}
        </div>
        <div className="max-h-[70vh] overflow-y-auto px-4 py-4">{children}</div>
        {footer && <div className="border-t border-slate-100 dark:border-slate-800 px-4 py-3.5">{footer}</div>}
      </div>
    </div>
  )
}

/**
 * Common reasons as one-click chips above a free-text refusal field, the
 * common case fills the field in one tap, and it stays a normal, editable
 * `TextInput` for anything the canned list doesn't cover.
 */
export function QuickReasons({ options, onPick }: { options: string[]; onPick: (text: string) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((option) => (
        <button
          key={option}
          type="button"
          onClick={() => onPick(option)}
          className="rounded-full border border-slate-200 dark:border-slate-700 px-2.5 py-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:border-slate-300 dark:hover:border-slate-600 hover:bg-slate-50 dark:hover:bg-slate-800"
        >
          {option}
        </button>
      ))}
    </div>
  )
}

// ─── Data display ───────────────────────────────────────────────────────────

export function StatTile({
  label,
  value,
  hint,
  icon,
  tone = 'neutral',
}: {
  label: string
  value: string
  /** A plain caption, or a coloured trend readout, e.g. `TrendBadge` in `Analytics.tsx`. */
  hint?: ReactNode
  icon?: ReactNode
  tone?: 'neutral' | 'brand' | 'success' | 'warning'
}) {
  const tones = {
    neutral: 'text-slate-900 dark:text-slate-50',
    brand: 'text-brand-800 dark:text-brand-300',
    success: 'text-emerald-700 dark:text-emerald-400',
    warning: 'text-amber-700 dark:text-amber-400',
  }
  return (
    // Tighter on a phone, where tiles sit two to a row: smaller type, no
    // decorative icon squeezing the label onto a second line.
    <Card className="min-w-0 p-3 sm:p-4">
      <div className="flex items-start justify-between gap-2">
        <p className="text-xs font-medium text-slate-500 sm:text-sm dark:text-slate-400">{label}</p>
        {icon && <span className="hidden text-slate-300 sm:inline dark:text-slate-600">{icon}</span>}
      </div>
      <p className={cn('tabular mt-1.5 break-words text-xl font-bold tracking-tight sm:mt-2 sm:text-2xl', tones[tone])}>{value}</p>
      {hint && <p className="mt-1 text-[11px] leading-snug text-slate-500 sm:text-xs dark:text-slate-400">{hint}</p>}
    </Card>
  )
}

export function EmptyState({
  icon,
  title,
  detail,
  action,
}: {
  icon?: ReactNode
  title: string
  detail?: string
  action?: ReactNode
}) {
  return (
    <div className="flex flex-col items-center px-6 py-12 text-center">
      {icon && (
        <div className="mb-3 flex size-12 items-center justify-center rounded-2xl bg-slate-100 dark:bg-slate-800 text-slate-500 dark:text-slate-400">
          {icon}
        </div>
      )}
      <p className="font-semibold text-slate-800 dark:text-slate-100">{title}</p>
      {detail && <p className="mt-1 max-w-sm text-sm text-slate-500 dark:text-slate-400">{detail}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

/**
 * Wide tables scroll inside their own container, the page never scrolls
 * sideways. The scroll container is focusable and labelled so a keyboard user
 * can actually reach the overflowing content, and `caption` gives screen-reader
 * users the table's purpose before they start reading cells.
 */
/**
 * Gives every body cell without its own `label` the text of its column's
 * heading, so a table stacked into cards on a phone labels each value without
 * every page having to repeat its headings cell by cell. Re-run as rows load.
 */
function labelCellsFromHeadings(root: HTMLElement) {
  const headings: string[] = []
  root.querySelectorAll('thead tr:last-child th').forEach((th) => {
    const cell = th as HTMLTableCellElement
    const text = (cell.textContent ?? '').trim()
    for (let i = 0; i < Math.max(1, cell.colSpan); i++) headings.push(text)
  })
  if (headings.length === 0) return
  root.querySelectorAll('tbody tr').forEach((tr) => {
    let column = 0
    Array.from(tr.children).forEach((child) => {
      const cell = child as HTMLTableCellElement
      const heading = headings[column]
      // A cell spanning the whole row (an empty state, a group heading) needs no label.
      if (cell.colSpan < headings.length && !cell.hasAttribute('data-label') && heading) {
        cell.setAttribute('data-label', heading)
      }
      column += Math.max(1, cell.colSpan)
    })
  })
}

export function TableWrap({
  children,
  caption,
  stackOnPhone = true,
}: {
  children: ReactNode
  caption?: string
  /**
   * On a phone, show each row as a labelled card instead of a table wider than
   * the screen (see index.css). On by default; labels come from the headings
   * unless a `Td` gives its own. Pass `false` for a table that reads better
   * scrolled sideways.
   */
  stackOnPhone?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!root || !stackOnPhone) return
    labelCellsFromHeadings(root)
    const observer = new MutationObserver(() => labelCellsFromHeadings(root))
    observer.observe(root, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [stackOnPhone])

  return (
    <div
      ref={ref}
      className={cn('-mx-px overflow-x-auto', stackOnPhone && 'stack-on-phone')}
      tabIndex={0}
      role="region"
      aria-label={caption ? `${caption} (scrollable)` : 'Table (scrollable)'}
    >
      <table className="w-full min-w-[36rem] border-collapse text-sm">
        {caption && <caption className="sr-only">{caption}</caption>}
        {children}
      </table>
    </div>
  )
}

export function Th({
  children,
  className,
  align = 'left',
}: {
  children?: ReactNode
  className?: string
  align?: 'left' | 'right' | 'center'
}) {
  return (
    <th
      scope="col"
      className={cn(
        'border-b border-slate-200 dark:border-slate-700 bg-slate-50/80 dark:bg-slate-800/80 px-4 py-2.5 text-xs font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        align === 'left' && 'text-left',
        className,
      )}
    >
      {children}
    </th>
  )
}

export function Td({
  children,
  className,
  align = 'left',
  label,
}: {
  children?: ReactNode
  className?: string
  align?: 'left' | 'right' | 'center'
  /** Shown beside the value when the table is stacked on a phone. */
  label?: string
}) {
  return (
    <td
      data-label={label}
      className={cn(
        'border-b border-slate-100 dark:border-slate-800 px-4 py-3 text-slate-700 dark:text-slate-200',
        align === 'right' && 'text-right',
        align === 'center' && 'text-center',
        className,
      )}
    >
      {children}
    </td>
  )
}

// ─── Stepper (NFR-4.2, the step budget made visible) ───────────────────────

export function Stepper({ steps, current }: { steps: string[]; current: number }) {
  return (
    <ol className="flex items-center gap-1.5" aria-label="Purchase progress">
      {steps.map((step, index) => {
        const state = index < current ? 'done' : index === current ? 'active' : 'todo'
        return (
          <li
            key={step}
            aria-current={state === 'active' ? 'step' : undefined}
            className="flex min-w-0 flex-1 flex-col gap-1.5"
          >
            <span
              className={cn(
                'h-1.5 rounded-full transition-colors',
                state === 'done' && 'bg-brand-500',
                state === 'active' && 'bg-brand-700',
                state === 'todo' && 'bg-slate-200 dark:bg-slate-700',
              )}
            />
            <span
              className={cn(
                'truncate text-[11px] font-semibold tracking-wide uppercase',
                state === 'todo' ? 'text-slate-500 dark:text-slate-400' : 'text-brand-800 dark:text-brand-300',
              )}
            >
              {step}
              {/* The bar alone is colour-only; say the state out loud for AT. */}
              <span className="sr-only">
                {state === 'done' ? ' (completed)' : state === 'active' ? ' (current step)' : ' (not started)'}
              </span>
            </span>
          </li>
        )
      })}
    </ol>
  )
}

// ─── Callout ────────────────────────────────────────────────────────────────

export function Callout({
  tone = 'info',
  title,
  children,
  icon,
  className,
}: {
  tone?: 'info' | 'warning' | 'danger' | 'success'
  title?: string
  children: ReactNode
  icon?: ReactNode
  className?: string
}) {
  const tones = {
    info: 'bg-sky-50 dark:bg-sky-950/40 border-sky-200 dark:border-sky-800 text-sky-900 dark:text-sky-300',
    warning: 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800 text-amber-900 dark:text-amber-300',
    danger: 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-800 text-red-900 dark:text-red-300',
    success: 'bg-emerald-50 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-800 text-emerald-900 dark:text-emerald-300',
  }
  return (
    <div className={cn('rounded-xl border px-3.5 py-3 text-sm', tones[tone], className)}>
      <div className="flex gap-2.5">
        {icon && <span className="mt-0.5 shrink-0">{icon}</span>}
        <div className="min-w-0">
          {title && <p className="font-semibold">{title}</p>}
          <div className={cn(title && 'mt-0.5', 'leading-relaxed')}>{children}</div>
        </div>
      </div>
    </div>
  )
}

// ─── Copy-to-clipboard field (referral links, vouchers) ─────────────────────

export function CopyField({
  value,
  label,
  mono,
}: {
  value: string
  label?: string
  mono?: boolean
}) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Clipboard can be blocked; the value stays selectable on screen either way.
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <div className="flex items-stretch gap-2">
      <div className="min-w-0 flex-1 rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-800 px-3.5 py-2.5">
        {label && <p className="text-[11px] font-semibold tracking-wide text-slate-500 dark:text-slate-400 uppercase">{label}</p>}
        <p className={cn('truncate text-slate-800 dark:text-slate-100', mono && 'font-mono tracking-wide')}>{value}</p>
      </div>
      <Button variant="outline" onClick={copy} className="shrink-0" aria-label={`Copy ${label ?? value}`}>
        {copied ? <CheckIcon className="size-4 text-brand-600 dark:text-brand-300" /> : <CopyIcon className="size-4" />}
        <span className="hidden sm:inline">{copied ? 'Copied' : 'Copy'}</span>
      </Button>
    </div>
  )
}

/**
 * A bare copy icon for a reference sitting inline in a sentence or a badge,
 * where `CopyField`'s own boxed layout would be too heavy, a DataHub ticket
 * number quoted inside "Needs your attention"'s prose, or a manual order
 * number next to its badge in the orders table, for two.
 */
export function CopyIconButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false)

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value)
    } catch {
      // Clipboard can be blocked; the value is still visible to select by hand.
    }
    setCopied(true)
    window.setTimeout(() => setCopied(false), 1800)
  }

  return (
    <button
      type="button"
      onClick={copy}
      aria-label={`Copy ${value}`}
      // The visible icon stays 20px so it doesn't dominate the row it sits in,
      // but the actual tap target is widened to the app's own 44px minimum
      // (`BUTTON_SIZES` above) via an invisible `::before` that doesn't
      // affect layout, a small icon-only button is otherwise the easiest
      // thing on the page to miss on a phone.
      className="relative inline-flex size-5 items-center justify-center rounded-md before:absolute before:-inset-3 before:content-[''] hover:bg-black/5 dark:hover:bg-white/10"
    >
      {copied ? <CheckIcon className="size-3.5" /> : <CopyIcon className="size-3.5" />}
    </button>
  )
}

export interface Choice<T extends string> {
  value: T
  title: string
  detail: string
  /** Red text, for an answer that undoes something. */
  danger?: boolean
}

/**
 * The answers to one question as a vertical list of cards, each with a line
 * saying what it means. Used inside a form for any choice that decides what
 * happens next (which supplier, which way), so it is its own step and cannot
 * be skimmed past the way a small toggle row can.
 */
export function ChoiceList<T extends string>({
  choices,
  onPick,
  selected,
}: {
  choices: Choice<T>[]
  onPick: (value: T) => void
  /** Marks the current answer when coming back to this step. */
  selected?: T | null
}) {
  return (
    <div className="space-y-2">
      {choices.map((c) => (
        <button
          key={c.value}
          type="button"
          onClick={() => onPick(c.value)}
          className={cn(
            'w-full rounded-xl border p-3.5 text-left hover:border-brand-400 hover:bg-brand-50/60 dark:hover:bg-brand-950/30',
            selected === c.value
              ? 'border-brand-400 bg-brand-50/60 dark:bg-brand-950/30'
              : 'border-slate-200 dark:border-slate-700',
          )}
        >
          <span
            className={cn(
              'block text-sm font-semibold',
              c.danger ? 'text-red-700 dark:text-red-400' : 'text-slate-900 dark:text-slate-50',
            )}
          >
            {c.title}
          </span>
          <span className="mt-0.5 block text-xs text-slate-500 dark:text-slate-400">{c.detail}</span>
        </button>
      ))}
    </div>
  )
}

/**
 * "What happened?" before any form: one question, a short list of answers,
 * each opening the one form that records it. The pattern for any row with
 * more than one way forward, instead of a cluster of buttons and text links.
 */
export function ChoiceModal<T extends string>({
  open,
  title,
  question,
  choices,
  onPick,
  onClose,
  onBack,
}: {
  open: boolean
  title: string
  question: ReactNode
  choices: Choice<T>[]
  onPick: (value: T) => void
  onClose: () => void
  onBack?: () => void
}) {
  return (
    <Modal open={open} onClose={onClose} onBack={onBack} title={title}>
      <p className="text-sm text-slate-600 dark:text-slate-300">{question}</p>
      <div className="mt-4">
        <ChoiceList choices={choices} onPick={onPick} />
      </div>
      <Button className="mt-4" block variant="outline" onClick={onClose}>
        Cancel
      </Button>
    </Modal>
  )
}
