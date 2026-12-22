import { UndoBar } from '../lib/undo'
import { ConnectionBar, SafeOutlet } from './SafeOutlet'
import { TourButton } from '../tours/LearnCard'
import { LicenseBanner } from './license'
import { BUSINESS } from '../lib/business'
import StorageNotice from './StorageNotice'
import { ReportProblemButton } from './ReportProblemButton'
import { useEffect, useState, type CSSProperties, type ReactNode } from 'react'
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useStore, type Toast } from '../state/store'
import { useBranding } from '../state/branding'
import { useRegisterPath, useShopPath } from '../lib/shopPath'
import { cedis, initials } from '../lib/format'
import { homePathFor, isAdmin, isSupport } from '../lib/roles'
import { useTheme } from '../lib/theme'
import type { Role } from '../data/types'
import { Badge, Button, Modal, cn } from './ui'
import { UnreadAnnouncementsModal } from './UnreadAnnouncementsModal'
import { api, apiAsset } from '../lib/api'
import { renderSimpleMarkdown } from '../lib/simpleMarkdown'
import {
  activeHoliday,
  HOLIDAYS,
  momentSpec,
  type Atmosphere,
  type HolidayTheme,
  type ParticleLayer,
  type ParticleMotion,
  type ParticleShape,
} from '../lib/holidays'
import { SHAPE_ICONS } from './seasonalIcons'
import { SeasonalDecor, SeasonalTint } from './SeasonalDecor'
import { celebrate, HeaderTrim, SeasonalMomentHost } from './SeasonalMoments'
import {
  AlertIcon,
  CashIcon,
  ChartIcon,
  CheckIcon,
  ChevronLeftIcon,
  ClockIcon,
  GlobeIcon,
  HelpIcon,
  SupportIcon,
  HomeIcon,
  LogoutIcon,
  MenuIcon,
  MoonIcon,
  ReceiptIcon,
  SearchIcon,
  SettingsIcon,
  ShieldIcon,
  StoreIcon,
  SunIcon,
  TagIcon,
  TrendUpIcon,
  UsersIcon,
  WalletIcon,
  XIcon,
} from './icons'

// ─── Brand ──────────────────────────────────────────────────────────────────

/**
 * The wordmark, and the way home.
 *
 * "Home" means the agent's storefront whenever a sell link is in force. Linking
 * it to `/` would walk a buyer out of the shop that brought them and into the
 * platform's own, the agent loses the sale they generated, which is the fastest
 * way to make agents stop sharing their links.
 */
export function Logo({ compact }: { compact?: boolean }) {
  const branding = useBranding()
  const home = useShopPath()('/')
  /**
   * Whether the uploaded logo is a wordmark (much wider than tall), read from
   * the image itself once it loads. Agents upload all sorts: a square badge,
   * or a wide banner with their name already in it. A wide one squeezed into
   * the 36px square every logo used to get became an unreadable sliver, so it
   * now keeps its own shape, and on a phone it stands in for the written name
   * rather than fighting it for the same few pixels.
   */
  const [wide, setWide] = useState(false)
  useEffect(() => setWide(false), [branding.logoUrl])

  return (
    <Link to={home} className="flex min-w-0 items-center gap-2.5" aria-label={`${branding.shopName || 'Shop'}, home`}>
      {/* An uploaded mark where there is one, and the shop's own initial where
          there is not, a hardcoded "J" on an agent's own shop reads as somebody
          else's brand. */}
      {branding.logoUrl ? (
        <img
          src={apiAsset(branding.logoUrl) ?? undefined}
          alt=""
          onLoad={(event) => {
            const img = event.currentTarget
            setWide(img.naturalHeight > 0 && img.naturalWidth / img.naturalHeight >= 1.8)
          }}
          className={cn(
            'shrink-0 object-contain',
            wide ? 'h-9 w-auto max-w-[9.5rem] object-left sm:max-w-[12rem]' : 'size-9 rounded-xl',
          )}
        />
      ) : (
        <span className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-brand-700 text-base font-bold text-white">
          {branding.shopName.trim().charAt(0).toUpperCase() || 'J'}
        </span>
      )}
      {!compact && (
        // Two lines rather than one: a shop name is the shop's identity, and
        // "A…" told a customer nothing about whose shop they were in. Long
        // names wrap once and only then shorten.
        <span className={cn('min-w-0 leading-tight', wide && 'hidden sm:block')}>
          <span className="line-clamp-2 text-[15px] font-bold tracking-tight break-words text-slate-900 sm:text-base dark:text-slate-50">
            {branding.shopName}
          </span>
          <span className="hidden truncate text-[11px] font-medium text-slate-500 sm:block dark:text-slate-400">
            Data · Airtime · Checkers
          </span>
        </span>
      )}
    </Link>
  )
}

// ─── Navigation model ───────────────────────────────────────────────────────

interface NavItem {
  to: string
  label: string
  icon: (props: { className?: string }) => ReactNode
  end?: boolean
  /** A small count shown on the nav item, currently only agent sign-ups waiting on Users. */
  badge?: number
  /**
   * One of the four mobile bottom-bar tabs, decided by how urgent the page
   * is, not by its position in the list below. Kept as an explicit flag
   * rather than "the first four items" so reordering or inserting into the
   * grouped list (Analytics and Assistant were both added after this array
   * was first written) can never silently bump something like Withdrawals
   * out of thumb reach without anyone noticing.
   */
  primary?: boolean
  /**
   * The sidebar/More-menu section this item renders under. Undefined items
   * render above the first section, un-headed, for the small number of
   * entry points (Overview, Analytics, Assistant) that aren't really "a
   * category" of admin work.
   */
  section?: string
}

/**
 * `shopPath` scopes shop links to the sell link in force, if any.
 *
 * Applied to a customer's "Buy" but deliberately NOT to an agent's "Browse
 * shop". They look like the same destination and are not: a customer shopping
 * through an agent's link must stay attributed to that agent, whereas an agent
 * opening the shop is reviewing their own catalogue, the margin column in
 * `Catalogue` only appears when no sell link is active, so scoping it would hide
 * from them the very numbers they went there to see.
 */
/** What each profile is called in the switcher. */
const PROFILE_LABEL: Partial<Record<Role, string>> = {
  superadmin: 'Platform',
  admin: 'Admin',
  agent: 'Agent',
  customer: 'Customer',
  support: 'Support',
}

/**
 * Grouped by function (Money / Orders / Catalogue / People / Platform), not
 * alphabetically or by how the API groups it, so a flat 17-item list isn't
 * the only way to find anything. `primary` marks the four mobile bottom-bar
 * tabs explicitly, independent of position in this array, Overview and All
 * orders are the daily check, Refunds and Withdrawals are money someone else
 * is waiting on. Group order and primary order used to be the same thing
 * (whichever four happened to be listed first), which is exactly how
 * Analytics and Assistant, both added later, silently bumped Refunds and
 * Withdrawals out of thumb reach without either becoming untrue as a
 * sentence in this comment, see `NavItem.primary`'s own doc.
 */
function navFor(
  role: Role,
  shopPath: (path: string) => string,
  pendingApplications = 0,
  needsAttentionCount = 0,
  openFeedbackCount = 0,
  unreadAnnouncementsCount = 0,
  pendingDomainsCount = 0,
): NavItem[] {
  if (isSupport(role)) {
    return [{ to: '/desk', label: 'Support inbox', icon: SupportIcon, end: true, primary: true }]
  }

  if (isAdmin(role)) {
    return [
      { to: '/admin/today', label: 'Today', icon: AlertIcon, primary: true },
      { to: '/admin', label: 'Overview', icon: HomeIcon, end: true, primary: true },
      // Not /admin/analytics on purpose, it reads a separate warehouse
      // database, computed on a schedule, not a live query like everything
      // else in this list.
      { to: '/analytics', label: 'Analytics', icon: ChartIcon },
      { to: '/admin/assistant', label: ' Assistant ', icon: HelpIcon },

      { to: '/admin/orders', label: 'All orders', icon: ReceiptIcon, section: 'Orders', primary: true },
      {
        to: '/admin/needs-attention',
        label: 'Needs attention',
        icon: AlertIcon,
        section: 'Orders',
        badge: needsAttentionCount > 0 ? needsAttentionCount : undefined,
      },
      // Renamed from "Approvals": this is DataHub-blocked phone numbers, not
      // agent sign-ups, those wait on Users instead (see the badge below),
      // and sharing the word "approvals" between two unrelated queues was
      // sending admins to the wrong screen.
      { to: '/admin/approvals', label: 'Number approvals', icon: ShieldIcon, section: 'Orders' },
      { to: '/admin/numbers', label: 'Customer numbers', icon: UsersIcon, section: 'Orders' },
      { to: '/admin/buy', label: 'Buy from any supplier', icon: ReceiptIcon, section: 'Orders' },

      { to: '/admin/refunds', label: 'Refunds', icon: ReceiptIcon, section: 'Money', primary: true },
      { to: '/admin/withdrawals', label: 'Withdrawals', icon: CashIcon, section: 'Money', primary: true },
      { to: '/admin/finance', label: 'Finance', icon: CashIcon, section: 'Money' },
      { to: '/admin/treasury', label: 'Paystack balance', icon: CashIcon, section: 'Money' },
      // Superadmin only, matches the route guard: correcting a logged
      // capital movement is one step more sensitive than logging a fresh
      // one, and this is easy to miss entirely if it's never in the nav.
      ...(role === 'superadmin'
        ? [
            {
              to: '/admin/finance/float-corrections',
              label: 'Float corrections',
              icon: SearchIcon,
              section: 'Money',
            },
          ]
        : []),
      { to: '/admin/float-risk', label: 'Float risk', icon: AlertIcon, section: 'Money' },
      { to: '/admin/subscriptions', label: 'Subscriptions', icon: ClockIcon, section: 'Money' },

      { to: '/admin/prices', label: 'Cost prices', icon: TagIcon, section: 'Catalogue' },
      {
        to: '/admin/catalogue-accuracy',
        label: 'Catalogue accuracy',
        icon: TrendUpIcon,
        section: 'Catalogue',
      },
      { to: '/admin/branding', label: 'Branding', icon: StoreIcon, section: 'Catalogue' },
      {
        to: '/admin/branding-requests',
        label: 'Agent requests',
        icon: StoreIcon,
        section: 'Catalogue',
      },

      {
        to: '/admin/users',
        label: 'Users',
        icon: UsersIcon,
        section: 'People',
        badge: pendingApplications > 0 ? pendingApplications : undefined,
      },
      {
        to: '/admin/feedback',
        label: 'Feedback',
        icon: HelpIcon,
        section: 'People',
        badge: openFeedbackCount > 0 ? openFeedbackCount : undefined,
      },
      {
        // An admin with something unread goes straight to Received, the page
        // the badge is actually counting, rather than landing on Sent and
        // having to find their way there. Superadmin composes but is never a
        // recipient, so this always points at Sent for them.
        to: role === 'admin' && unreadAnnouncementsCount > 0 ? '/admin/announcements/received' : '/admin/announcements',
        label: 'Announcements',
        icon: AlertIcon,
        section: 'People',
        badge: role === 'admin' && unreadAnnouncementsCount > 0 ? unreadAnnouncementsCount : undefined,
      },

      { to: '/admin/settings', label: 'Settings', icon: SettingsIcon, section: 'Platform' },
      // Platform access belongs to the operator, not the business owner. An
      // admin must not be shown a door they cannot open. Approving a custom
      // domain is the same kind of trust decision, vouching that whoever
      // asked for it actually controls it, so it sits here too.
      { to: '/desk', label: 'Support inbox', icon: SupportIcon, section: 'People', end: true },
      { to: '/admin/support-team', label: 'Support team', icon: UsersIcon, section: 'People' },
      ...(role === 'superadmin'
        ? [
            { to: '/admin/team', label: 'Platform team', icon: ShieldIcon, section: 'Platform' },
            {
              to: '/admin/domains',
              label: 'Custom domains',
              icon: GlobeIcon,
              section: 'Platform',
              badge: pendingDomainsCount > 0 ? pendingDomainsCount : undefined,
            },
          ]
        : []),
    ]
  }

  if (role === 'agent') {
    // Agents have earnings, not a wallet, they never pre-fund anything.
    return [
      { to: '/app', label: 'Dashboard', icon: HomeIcon, end: true, primary: true },
      { to: '/app/assistant', label: ' Assistant ', icon: HelpIcon },

      { to: '/app/referrals', label: 'Sell & refer', icon: StoreIcon, section: 'Sell', primary: true },
      { to: '/app/pricing', label: 'My prices', icon: TagIcon, section: 'Sell' },
      { to: '/app/shop-look', label: 'Shop look', icon: StoreIcon, section: 'Sell' },
      // Unscoped on purpose, see the note above navFor.
      { to: '/shop', label: 'Browse shop', icon: UsersIcon, section: 'Sell' },

      { to: '/app/earnings', label: 'Earnings', icon: WalletIcon, section: 'Money', primary: true },
      { to: '/app/withdrawals', label: 'Withdraw', icon: CashIcon, section: 'Money' },

      { to: '/app/orders', label: 'Sales', icon: ReceiptIcon, section: 'Activity', primary: true },
      { to: '/app/reports', label: 'Reports', icon: ChartIcon, section: 'Activity' },

      { to: '/app/feedback', label: 'Feedback', icon: HelpIcon },
      {
        to: '/app/announcements',
        label: 'Announcements',
        icon: AlertIcon,
        badge: unreadAnnouncementsCount > 0 ? unreadAnnouncementsCount : undefined,
      },
    ]
  }

  /**
   * The customer menu, minus the wallet.
   *
   * Customer accounts are no longer created, a buyer pays per order with Mobile
   * Money and needs none, so this is only ever seen by an account that predates
   * that. The wallet entry is gone because there is nothing to top it up with;
   * leaving it would be a link to a page that can only refuse.
   */
  return [
    { to: '/app', label: 'Dashboard', icon: HomeIcon, end: true, primary: true },
    { to: shopPath('/shop'), label: 'Buy', icon: StoreIcon, primary: true },
    { to: '/app/orders', label: 'Orders', icon: ReceiptIcon, primary: true },
    { to: '/app/reports', label: 'My spending', icon: ChartIcon, primary: true },
  ]
}

/**
 * Consecutive runs of the same `section`, in the order the list already
 * defines, `navFor()` already writes each section's items together so this
 * is a grouping pass, not a sort. `undefined` sections (Overview, Analytics,
 * Assistant) come back as their own headless run, rendered with no label.
 */
function sectioned(items: NavItem[]): { section: string | undefined; items: NavItem[] }[] {
  const groups: { section: string | undefined; items: NavItem[] }[] = []
  for (const item of items) {
    const current = groups[groups.length - 1]
    if (current && current.section === item.section) current.items.push(item)
    else groups.push({ section: item.section, items: [item] })
  }
  return groups
}

/** A small waiting-count on a nav item, currently just agent sign-ups on Users. */
function NavBadge({ count, className }: { count: number; className?: string }) {
  return (
    <span
      className={cn(
        'flex size-5 shrink-0 items-center justify-center rounded-full bg-brand-600 text-[11px] font-bold text-white',
        className,
      )}
    >
      {count > 9 ? '9+' : count}
    </span>
  )
}

const navLinkClass = ({ isActive }: { isActive: boolean }) =>
  cn(
    'flex items-center gap-3 rounded-xl px-3 py-2.5 text-[15px] font-medium transition-colors',
    isActive
      ? 'bg-brand-50 dark:bg-brand-900/40 text-brand-800 dark:text-brand-300'
      : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-50',
  )

// ─── Shell ──────────────────────────────────────────────────────────────────

/** Where a role lands when it needs somewhere to go, its own dashboard. */
function homeFor(role: Role): string {
  return homePathFor(role)
}

export function RequireAuth({ role, roles }: { role?: Role; roles?: Role[] }) {
  const { session } = useStore()
  const location = useLocation()

  // The full path, not just `pathname`. A deep link like an admin's
  // "?status=open" filter or a feedback item's own reference in the URL
  // would otherwise survive the trip to `/login` and then get silently
  // dropped, landing back on the bare page instead of the exact spot the
  // link pointed at.
  if (!session)
    return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />

  // Support staff work in the support inbox and nowhere else: anything else
  // that needs a sign-in sends them back to it, so no screen built for another
  // role is ever half-shown to them.
  if (isSupport(session.role) && !location.pathname.startsWith('/desk')) {
    return <Navigate to="/desk" replace />
  }

  // `roles` generalises the single-`role` gate below to "any of these", used
  // where a route belongs to more than one role (e.g. /info, staff-only but
  // open to both admin and agent) without loosening it to every signed-in
  // session the way omitting both props does.
  const allowedRoles = roles ?? (role ? [role] : null)
  // A superadmin satisfies an `admin` gate, mirroring the server's guard. Without
  // this the operator could reach the API but not the screens that call it.
  const allowed =
    !allowedRoles ||
    allowedRoles.some((r) => session.role === r || (r === 'admin' && isAdmin(session.role)))
  // `homeFor`, not a hardcoded `/app`: an admin who lands here on a mismatched
  // agent-only route (or mid-switch, see `swap` below) belongs at `/admin`,
  // not at the agent dashboard.
  if (!allowed) return <Navigate to={homeFor(session.role)} replace />

  /**
   * An agent who has not been approved sees one screen, whatever they navigate to.
   *
   * Not a redirect loop risk: `/app/status` is reached through this same guard and
   * is excluded below. Enforcing it here rather than page by page means a new agent
   * screen cannot forget to check, and every one of them would be broken for a
   * pending agent anyway, since their code does not resolve as a seller.
   */
  if (
    session.role === 'agent' &&
    session.status !== 'active' &&
    location.pathname !== '/app/status'
  ) {
    return <Navigate to="/app/status" replace />
  }

  return <Outlet />
}

/**
 * A site-wide warning banner, set by James for something like a network
 * running slow, not something to interrupt anyone with, so it never pops
 * up or asks to be dismissed; it just sits in view for as long as the
 * situation lasts, the same for a guest, an agent or an admin. Renders
 * nothing when there's nothing set.
 *
 * Shown in both shells (below), never inside a single page, a page-level
 * placement would mean it comes and goes as someone navigates, when the
 * whole point is that it stays put regardless of where they are.
 */
function SiteNotice() {
  const { siteNotice } = useStore()
  if (!siteNotice) return null

  return (
    <div className="border-b border-amber-200 bg-amber-50 px-4 py-2.5 dark:border-amber-900 dark:bg-amber-950/60">
      <div className="mx-auto flex max-w-7xl items-start gap-2 text-sm font-medium text-amber-900 dark:text-amber-200">
        <AlertIcon className="mt-0.5 size-4.5 shrink-0" />
        <div className="space-y-1">{renderSimpleMarkdown(siteNotice)}</div>
      </div>
    </div>
  )
}

/** sessionStorage key holding the exact notice text last dismissed, not just a flag: a genuinely new notice (even mid-session) must still show, and clearing storage or opening a new tab starts fresh. */
const SITE_NOTICE_DISMISSED_KEY = 'siteNoticeDismissedText'

/**
 * The same site-wide notice as `SiteNotice` above, for guests on the public
 * storefront specifically, as a modal instead of a banner: James found the
 * banner easy to miss entirely (real complaints of customers never seeing
 * it), so this interrupts once instead of sitting passively in the corner.
 *
 * Shown once per browser session per distinct notice: dismissing it (by the
 * "Noted" button, the backdrop, or Escape, all treated the same, seeing it
 * once is what matters) is remembered in `sessionStorage` against the exact
 * text shown, so a refresh or another page in the same tab never re-shows
 * it, but a new tab, a new session, or James changing the notice to
 * something new all do. Renders nothing when there's nothing set, same as
 * `SiteNotice`. Public storefront only, `AppShell` keeps the plain banner:
 * an agent or admin is signed in and working, not someone to interrupt with
 * a popup every time a shift starts.
 */
function SiteNoticeModal() {
  const { siteNotice } = useStore()
  const [open, setOpen] = useState(false)

  useEffect(() => {
    if (!siteNotice) {
      setOpen(false)
      return
    }
    let dismissed: string | null = null
    try {
      dismissed = sessionStorage.getItem(SITE_NOTICE_DISMISSED_KEY)
    } catch {
      // Private browsing or storage disabled, fail open: better to show the
      // notice every time than to silently never show it at all.
    }
    setOpen(dismissed !== siteNotice)
  }, [siteNotice])

  const dismiss = () => {
    setOpen(false)
    try {
      sessionStorage.setItem(SITE_NOTICE_DISMISSED_KEY, siteNotice ?? '')
    } catch {
      // Nothing to persist against, worst case this shows again next time,
      // never worse than that.
    }
  }

  if (!siteNotice) return null

  return (
    <Modal
      open={open}
      onClose={dismiss}
      title="A note before you continue"
      footer={
        <Button block onClick={dismiss}>
          <CheckIcon className="size-4" /> Noted
        </Button>
      }
    >
      <div className="flex items-start gap-2.5 text-sm text-slate-700 dark:text-slate-200">
        <AlertIcon className="mt-0.5 size-4.5 shrink-0 text-amber-600 dark:text-amber-400" />
        <div className="space-y-2">{renderSimpleMarkdown(siteNotice)}</div>
      </div>
    </Modal>
  )
}

/**
 * One box to find an order from anywhere in the admin: a phone number,
 * reference, agent or product. Opens All orders searched for it.
 */
function AdminSearch({ onSearch }: { onSearch: (q: string) => void }) {
  const [q, setQ] = useState('')
  return (
    <form
      role="search"
      className="relative hidden md:block"
      onSubmit={(event) => {
        event.preventDefault()
        if (q.trim()) onSearch(q.trim())
      }}
    >
      <SearchIcon className="pointer-events-none absolute inset-y-0 left-2.5 my-auto size-4 text-slate-400" />
      <input
        type="search"
        aria-label="Find an order by phone, reference or agent"
        placeholder="Phone, reference or agent"
        value={q}
        onChange={(event) => setQ(event.target.value)}
        className="h-9 w-56 rounded-xl border border-slate-200 bg-white pl-8 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-100 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-50"
      />
    </form>
  )
}

export function AppShell() {
  const { session, balance, logout, profiles, switchProfile, unreadAnnouncementsCount } = useStore()
  const [switching, setSwitching] = useState(false)
  const navigate = useNavigate()
  const location = useLocation()

  // Which admin pages are actually used, path only, see the Team page.
  useEffect(() => {
    if (session && isAdmin(session.role) && location.pathname.startsWith('/admin')) {
      api.recordUsage(location.pathname).catch(() => undefined)
    }
  }, [location.pathname, session])

  /**
   * A route change driven by `history.push` (what every in-app `<Link>` does)
   * does not get the browser's native jump-to-anchor behaviour that a real
   * page load with a `#hash` in the URL gets, so a link like
   * `/admin/settings#your-details` would land on the page without ever
   * scrolling to it. Handled once here rather than per-page.
   */
  useEffect(() => {
    if (!location.hash) return
    const target = document.getElementById(location.hash.slice(1))
    target?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [location.pathname, location.hash])

  /**
   * Move to another of this person's profiles, and land somewhere it makes sense.
   *
   * The destination matters: switching to an agent while standing on an admin
   * page would leave you on a route your new role cannot open, and the guard
   * would bounce you somewhere arbitrary. So the switch decides where you go.
   *
   * `switchProfile` commits the new session to the store as soon as its own
   * request answers, before the catalogue/session data it also loads has
   * finished, so `RequireAuth` above sees the new role while the URL is still
   * the old page and, correctly, redirects on its own before this function
   * ever gets to. Navigating again afterwards to that same page a second time
   * left the screen blank instead of just doing nothing, some interruption in
   * the middle of matching routes, not a crash anything here logs. Checking
   * the real URL first avoids ever sending a second, redundant navigation to
   * where the guard has already put us.
   */
  const swap = async (userId: string) => {
    if (!session || userId === session.id || switching) return
    setSwitching(true)
    try {
      const next = await switchProfile(userId)
      const destination = homeFor(next.role)
      if (window.location.pathname !== destination) navigate(destination, { replace: true })
    } finally {
      setSwitching(false)
    }
  }
  const shopPath = useShopPath()
  const [moreOpen, setMoreOpen] = useState(false)

  /**
   * A count on the Users nav item, so a waiting agent sign-up is visible from
   * anywhere rather than only after opening Users itself. Fetched here, once
   * per admin session, rather than lifted into the global store: nothing else
   * in the app needs this number, and `Users`/`AgentApplications` already do
   * their own fetch of the same cheap endpoint for the actual queue.
   */
  const [pendingApplications, setPendingApplications] = useState(0)
  useEffect(() => {
    if (!session || !isAdmin(session.role)) return
    let live = true
    api
      .applicationQueue()
      .then((rows) => live && setPendingApplications(rows.length))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [session?.id, session?.role])

  /** Same reasoning as `pendingApplications` above, for the Needs attention badge. */
  const [needsAttentionCount, setNeedsAttentionCount] = useState(0)
  useEffect(() => {
    if (!session || !isAdmin(session.role)) return
    let live = true
    api
      .needsAttentionOrders()
      .then((rows) => live && setNeedsAttentionCount(rows.length))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [session?.id, session?.role])

  /** Same reasoning as `pendingApplications` above, for the Feedback badge. */
  const [openFeedbackCount, setOpenFeedbackCount] = useState(0)
  useEffect(() => {
    if (!session || !isAdmin(session.role)) return
    let live = true
    api
      .adminFeedbackOpenCount()
      .then((count) => live && setOpenFeedbackCount(count))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [session?.id, session?.role])

  /** Same reasoning as `pendingApplications` above, for the Custom domains badge. */
  const [pendingDomainsCount, setPendingDomainsCount] = useState(0)
  useEffect(() => {
    if (!session || session.role !== 'superadmin') return
    let live = true
    api
      .adminDomainsPendingCount()
      .then((count) => live && setPendingDomainsCount(count))
      .catch(() => undefined)
    return () => {
      live = false
    }
  }, [session?.id, session?.role])

  if (!session) return null

  const items = navFor(
    session.role,
    shopPath,
    pendingApplications,
    needsAttentionCount,
    openFeedbackCount,
    unreadAnnouncementsCount,
    pendingDomainsCount,
  )
  const primary = items.filter((item) => item.primary)
  const overflow = items.filter((item) => !item.primary)

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950">
      <SkipLink />

      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-2 px-3 sm:gap-3 sm:px-4">
          {/* The name shows on a phone too, up to two lines: it was hidden
              below `sm`, leaving an agent's own dashboard with just a tiny
              logo and no sign of whose shop it is. */}
          <Logo />

          <div className="ml-auto flex shrink-0 items-center gap-2 sm:gap-3">
            {isAdmin(session.role) && <AdminSearch onSearch={(q) => navigate(`/admin/orders?ref=${encodeURIComponent(q)}`)} />}
            {!isAdmin(session.role) && !isSupport(session.role) && (
              <Link
                /* Always earnings. The wallet route was withdrawn with customer
                   accounts, so the other branch pointed at nothing. */
                to="/app/earnings"
                title={session.role === 'agent' ? 'Earnings available' : 'Balance'}
                className="tabular flex items-center gap-2 rounded-xl border border-brand-100 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/40 px-3 py-1.5 text-sm font-bold text-brand-800 dark:text-brand-300 hover:bg-brand-100"
              >
                <WalletIcon className="size-4" />
                {cedis(balance)}
              </Link>
            )}
            {/* Only when there is something to switch to. One profile needs no
                control, and an empty picker reads as a broken feature. */}
            {profiles.length > 1 ? (
              <label className="flex items-center gap-1.5">
                <span className="sr-only">Switch profile</span>
                <ShieldIcon className="size-3.5 text-brand-700 dark:text-brand-300" />
                <select
                  value={session.id}
                  disabled={switching}
                  onChange={(event) => void swap(event.target.value)}
                  className="rounded-xl border border-brand-100 dark:border-brand-800 bg-brand-50 dark:bg-brand-900/40 px-2 py-1.5 text-sm font-bold text-brand-800 dark:text-brand-300 disabled:opacity-60"
                >
                  {profiles.map((profile) => (
                    <option key={profile.id} value={profile.id}>
                      {PROFILE_LABEL[profile.role] ?? profile.role}
                    </option>
                  ))}
                </select>
              </label>
            ) : (
              isAdmin(session.role) && (
                <Badge tone="brand">
                  <ShieldIcon className="size-3.5" />{' '}
                  {session.role === 'superadmin' ? 'Platform' : 'Admin'}
                </Badge>
              )
            )}
            <span className="hidden size-9 items-center sm:flex justify-center rounded-full bg-slate-800 text-xs font-bold text-white dark:bg-slate-200 dark:text-slate-900">
              {initials(session.name)}
            </span>
            <TourButton />
            {/* Theme and log out move into "More" below `lg` (where the
                bottom bar is), giving the shop name the room it needs. */}
            <span className="hidden lg:inline-flex">
              <ThemeToggle />
            </span>
            <button
              type="button"
              onClick={logout}
              aria-label="Log out"
              // `before:-inset-1` widens the actual tap target to the app's
              // 44px minimum without growing the visible hover halo.
              className="relative hidden rounded-lg p-2 text-slate-500 dark:text-slate-400 before:absolute before:-inset-1 before:content-[''] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200 lg:block"
            >
              <LogoutIcon className="size-5" />
            </button>
          </div>
        </div>
      </header>

      <SiteNotice />
      <LicenseBanner />
      <UnreadAnnouncementsModal />

      <div className="mx-auto flex max-w-7xl gap-6 px-3 sm:px-4">
        {/*
          `h-[calc(100dvh-3.75rem)]` pins this to exactly the space below the
          sticky header (`top-15` is that same 3.75rem), so `overflow-y-auto`
          on the nav itself has a real boundary to scroll within, without it
          a long nav (17 items for a superadmin) just grows the whole
          sidebar and scrolls the entire page to reach the bottom of it,
          dragging the header out of view along with it. The profile card
          stays a normal flex child below the nav rather than something
          pinned, so it scrolls out of view too on a short screen rather
          than permanently eating space every other row could use.
        */}
        <aside className="sticky top-15 hidden h-[calc(100dvh-3.75rem)] w-56 shrink-0 flex-col py-5 lg:flex">
          <nav className="min-h-0 flex-1 space-y-4 overflow-y-auto pr-1">
            {sectioned(items).map((group, index) => (
              <div key={group.section ?? `_${index}`} className="space-y-1">
                {group.section && (
                  <p className="px-2.5 pt-1 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500 uppercase">
                    {group.section}
                  </p>
                )}
                {group.items.map((item) => (
                  <NavLink key={item.to} to={item.to} end={item.end} className={navLinkClass}>
                    <item.icon className="size-5 shrink-0" />
                    {item.label}
                    {Boolean(item.badge) && <NavBadge count={item.badge as number} className="ml-auto" />}
                  </NavLink>
                ))}
              </div>
            ))}
          </nav>
          <div className="mt-5 shrink-0 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 p-3.5">
            <p className="text-xs font-semibold text-slate-700 dark:text-slate-200">{session.name}</p>
            <p className="mt-0.5 text-xs text-slate-500 dark:text-slate-400">{session.phone}</p>
            {session.role === 'agent' && (
              <p className="mt-2 font-mono text-xs text-brand-700 dark:text-brand-300">{session.referralCode}</p>
            )}
            {isAdmin(session.role) && <VersionInfo />}
          </div>
        </aside>

        <main id="main" className="min-w-0 flex-1 py-5 pb-28 lg:pb-10">
          <SafeOutlet />
        </main>
      </div>

      {/* Mobile bottom navigation, four thumb targets plus overflow. */}
      <nav className="fixed inset-x-0 bottom-0 z-30 border-t border-slate-200 dark:border-slate-700 bg-white/95 dark:bg-slate-900/95 pb-[env(safe-area-inset-bottom)] backdrop-blur lg:hidden">
        <div className="flex">
          {primary.map((item) => (
            <NavLink
              key={item.to}
              to={item.to}
              end={item.end}
              className={({ isActive }) =>
                cn(
                  'flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-semibold',
                  isActive ? 'text-brand-700 dark:text-brand-300' : 'text-slate-500 dark:text-slate-400',
                )
              }
            >
              <item.icon className="size-5.5" />
              {item.label}
            </NavLink>
          ))}
          {/* Always shown: it also holds the account, theme and log out,
              which every role needs on a phone, even one with no overflow. */}
          <button
              type="button"
              onClick={() => setMoreOpen(true)}
              className="relative flex flex-1 flex-col items-center gap-1 py-2.5 text-[11px] font-semibold text-slate-500 dark:text-slate-400"
            >
              <span className="relative">
                <MenuIcon className="size-5.5" />
                {overflow.some((item) => item.badge) && (
                  <span className="absolute -right-1 -top-1 size-2.5 rounded-full bg-brand-600" />
                )}
              </span>
              More
            </button>
        </div>
      </nav>

      <Modal open={moreOpen} onClose={() => setMoreOpen(false)} title="More">
        <nav className="space-y-4">
          {sectioned(overflow).map((group, index) => (
            <div key={group.section ?? `_${index}`} className="space-y-1">
              {group.section && (
                <p className="px-2.5 text-[11px] font-semibold tracking-wide text-slate-400 dark:text-slate-500 uppercase">
                  {group.section}
                </p>
              )}
              {group.items.map((item) => (
                <NavLink
                  key={item.to}
                  to={item.to}
                  className={navLinkClass}
                  onClick={() => setMoreOpen(false)}
                >
                  <item.icon className="size-5 shrink-0" />
                  {item.label}
                  {Boolean(item.badge) && <NavBadge count={item.badge as number} className="ml-auto" />}
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="mt-4 space-y-1 border-t border-slate-200 pt-4 dark:border-slate-700">
          <div className="flex items-center gap-3 px-2.5 pb-2">
            <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-slate-800 text-xs font-bold text-white dark:bg-slate-200 dark:text-slate-900">
              {initials(session.name)}
            </span>
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-slate-900 dark:text-slate-50">{session.name}</p>
              <p className="truncate text-xs text-slate-500 dark:text-slate-400">
                {session.phone}
                {session.role === 'agent' && <span className="ml-2 font-mono text-brand-700 dark:text-brand-300">{session.referralCode}</span>}
              </p>
            </div>
          </div>
          <div className="flex items-center justify-between rounded-lg px-2.5 py-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300">
            Dark mode
            <ThemeToggle />
          </div>
          <button
            type="button"
            onClick={() => {
              setMoreOpen(false)
              logout()
            }}
            className="flex w-full items-center gap-3 rounded-lg px-2.5 py-2.5 text-sm font-semibold text-rose-700 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <LogoutIcon className="size-5" /> Log out
          </button>
        </div>
        {isAdmin(session.role) && (
          <div className="mt-4 border-t border-slate-200 pt-3 dark:border-slate-700">
            <VersionInfo />
          </div>
        )}
      </Modal>

      {/* Staff run the support desk, they are not who it is for. */}
      {session && !isAdmin(session.role) && !isSupport(session.role) && <ReportProblemButton to="/support" aboveNav />}
      <ToastHost />
      <UndoBar />
      <ConnectionBar />
    </div>
  )
}

/** "5 Nov, 15:21" in the viewer's own time. */
function shortWhen(iso: string | null | undefined): string {
  if (!iso) return 'unknown'
  return new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
}

/**
 * Which version of the site and of the server is live, and the last database
 * update, so an admin can see a push land. Built times, not commit ids: the
 * images are built without git history.
 */
function VersionInfo() {
  const [server, setServer] = useState<Awaited<ReturnType<typeof api.serverVersion>> | null>(null)
  const [failed, setFailed] = useState(false)
  useEffect(() => {
    api.serverVersion().then(setServer).catch(() => setFailed(true))
  }, [])

  const appCommit = String(import.meta.env.VITE_BUILD_COMMIT ?? '')
  const migration = server?.latestMigration
  // "20261105120000_refund_pay_to_phone" → "refund pay to phone"
  const migrationLabel = migration ? migration.name.replace(/^\d+_/, '').replace(/_/g, ' ') : null

  return (
    <dl className="mt-3 space-y-1 border-t border-slate-100 pt-2.5 text-[11px] leading-snug text-slate-500 dark:border-slate-800 dark:text-slate-400">
      <div>
        <dt className="inline font-semibold text-slate-600 dark:text-slate-300">Site </dt>
        <dd className="inline tabular">
          built {shortWhen(String(import.meta.env.VITE_BUILT_AT ?? ''))}
          {appCommit ? ` · ${appCommit}` : ''}
        </dd>
      </div>
      <div>
        <dt className="inline font-semibold text-slate-600 dark:text-slate-300">Server </dt>
        <dd className="inline tabular">
          {failed ? 'not answering' : server ? `built ${shortWhen(server.builtAt)}${server.commit ? ` · ${server.commit}` : ''}` : '…'}
        </dd>
      </div>
      {migrationLabel && (
        <div>
          <dt className="inline font-semibold text-slate-600 dark:text-slate-300">Database </dt>
          <dd className="inline">
            {migrationLabel}, {shortWhen(migration?.appliedAt)}
          </dd>
        </div>
      )}
    </dl>
  )
}

/**
 * A deliberately separate shell from `AppShell`, no sidebar, no bottom nav.
 *
 * Analytics reads its own warehouse database, computed on a schedule, and the
 * user asked for it to feel like its own dashboard rather than one more page
 * in the admin app it happens to be deployed alongside. `RequireAuth` still
 * gates it and the header still carries the same logout/theme controls, so an
 * admin never re-authenticates to get here, they just leave the admin chrome
 * behind, with one link back to it.
 */
export function AnalyticsShell() {
  const { session, logout } = useStore()
  if (!session) return null

  return (
    <div className="min-h-dvh bg-slate-50 dark:bg-slate-950">
      <SkipLink />
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center gap-3 px-3 sm:px-4">
          <Logo compact />
          <span className="hidden font-bold tracking-tight text-slate-900 dark:text-slate-50 sm:block">
            Analytics
          </span>
          <div className="ml-auto flex items-center gap-2 sm:gap-3">
            <Link
              to={homeFor(session.role)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-200 dark:border-slate-700 px-3 py-1.5 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              <ChevronLeftIcon className="size-4" />
              <span className="hidden sm:inline">Back to admin</span>
            </Link>
            <span className="hidden size-9 items-center sm:flex justify-center rounded-full bg-slate-800 text-xs font-bold text-white dark:bg-slate-200 dark:text-slate-900">
              {initials(session.name)}
            </span>
            <TourButton />
            <ThemeToggle />
            <button
              type="button"
              onClick={logout}
              aria-label="Log out"
              className="relative rounded-lg p-2 text-slate-500 dark:text-slate-400 before:absolute before:-inset-1 before:content-[''] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
            >
              <LogoutIcon className="size-5" />
            </button>
          </div>
        </div>
      </header>

      <main id="main" className="mx-auto max-w-7xl px-3 py-5 sm:px-4">
        <SafeOutlet />
      </main>

      <ToastHost />
      <UndoBar />
      <ConnectionBar />
    </div>
  )
}

// ─── Public chrome ──────────────────────────────────────────────────────────

/** WCAG 2.4.1, the first thing in the tab order jumps past the nav. */
export function SkipLink() {
  return (
    <a href="#main" className="skip-link">
      Skip to main content
    </a>
  )
}

/** Switches `data-theme` on `<html>`, see `useTheme` for what that drives. */
export function ThemeToggle() {
  const { theme, toggle } = useTheme()
  return (
    <button
      type="button"
      onClick={toggle}
      aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
      // `before:-inset-1` widens the actual tap target to the app's 44px
      // minimum without growing the visible hover halo.
      className="relative rounded-lg p-2 text-slate-500 dark:text-slate-400 before:absolute before:-inset-1 before:content-[''] hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-700 dark:hover:text-slate-200"
    >
      {theme === 'dark' ? <SunIcon className="size-5" /> : <MoonIcon className="size-5" />}
    </button>
  )
}

export function PublicShell() {
  const { session } = useStore()
  const shopPath = useShopPath()
  const registerPath = useRegisterPath()
  /**
   * On a phone the header used to carry the logo, track, theme, "Log in" and
   * "Sell with us" side by side, and the shop's name lost: it was squeezed to
   * "A…". Below `sm` the secondary actions now live behind one menu button,
   * leaving the name the room it needs. Track order stays out, it is the one
   * way back in for a guest whose order went wrong.
   */
  const [menuOpen, setMenuOpen] = useState(false)
  const close = () => setMenuOpen(false)
  const menuLink =
    'flex items-center gap-3 rounded-xl px-3 py-3 text-base font-semibold text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'

  return (
    <div className="min-h-dvh bg-white dark:bg-slate-950">
      <SkipLink />
      <header className="sticky top-0 z-30 border-b border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-6xl items-center gap-2 px-4 sm:gap-3">
          <Logo />
          <nav className="ml-auto flex shrink-0 items-center gap-1 sm:gap-3">
            <Link
              to={shopPath('/shop')}
              className="hidden rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 sm:block"
            >
              Buy data
            </Link>
            <Link
              to={shopPath('/checkers')}
              className="hidden rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 sm:block"
            >
              Result checkers
            </Link>
            <Link
              to={shopPath('/track')}
              aria-label="Track order"
              className="flex items-center gap-1.5 rounded-lg px-2.5 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 sm:px-3"
            >
              <ReceiptIcon className="size-5 sm:hidden" />
              <span className="hidden sm:inline">Track order</span>
            </Link>
            <span className="hidden sm:inline-flex">
              <ThemeToggle />
            </span>
            {session ? (
              <Link to={isAdmin(session.role) ? '/admin' : '/app'} className="hidden sm:block">
                <Button size="sm">My dashboard</Button>
              </Link>
            ) : (
              <>
                <Link to={shopPath('/login')} className="hidden sm:block">
                  <Button variant="ghost" size="sm">
                    Log in
                  </Button>
                </Link>
                <Link to={registerPath} className="hidden sm:block">
                  <Button size="sm">Become an agent</Button>
                </Link>
              </>
            )}
            <button
              type="button"
              onClick={() => setMenuOpen(true)}
              aria-label="Menu"
              aria-expanded={menuOpen}
              className="relative rounded-lg p-2 text-slate-600 before:absolute before:-inset-1 before:content-[''] hover:bg-slate-100 sm:hidden dark:text-slate-300 dark:hover:bg-slate-800"
            >
              <MenuIcon className="size-6" />
            </button>
          </nav>
        </div>
      </header>

      <Modal open={menuOpen} onClose={close} title="Menu">
        <nav className="space-y-1">
          <Link to={shopPath('/shop')} onClick={close} className={menuLink}>
            <StoreIcon className="size-5" /> Buy data
          </Link>
          <Link to={shopPath('/checkers')} onClick={close} className={menuLink}>
            <ReceiptIcon className="size-5" /> Result checkers
          </Link>
          <Link to={shopPath('/track')} onClick={close} className={menuLink}>
            <SearchIcon className="size-5" /> Track an order
          </Link>
          <Link to={shopPath('/support')} onClick={close} className={menuLink}>
            <SupportIcon className="size-5" /> Report a problem
          </Link>
        </nav>
        <div className="mt-4 space-y-2 border-t border-slate-200 pt-4 dark:border-slate-700">
          {session ? (
            <Link to={isAdmin(session.role) ? '/admin' : '/app'} onClick={close} className="block">
              <Button className="w-full">My dashboard</Button>
            </Link>
          ) : (
            <>
              <Link to={registerPath} onClick={close} className="block">
                <Button className="w-full">Become an agent</Button>
              </Link>
              <Link to={shopPath('/login')} onClick={close} className="block">
                <Button variant="outline" className="w-full">
                  Log in
                </Button>
              </Link>
            </>
          )}
          <div className="flex items-center justify-between rounded-xl px-3 py-2 text-sm font-semibold text-slate-600 dark:text-slate-300">
            Dark mode
            <ThemeToggle />
          </div>
        </div>
      </Modal>
      <SiteNoticeModal />
      <main id="main">
        <SafeOutlet />
      </main>
      <PublicFooter />
      <StorageNotice />
      <ReportProblemButton to={shopPath('/support')} />
      <ToastHost />
      <UndoBar />
      <ConnectionBar />
      <SeasonalEffects />
    </div>
  )
}

/** sessionStorage key for which holiday's popup was last dismissed, by its `key`, same per-notice-text pattern as `SITE_NOTICE_DISMISSED_KEY`: a new season still shows even mid-session, but dismissing this one doesn't re-nag for the rest of it. */
const HOLIDAY_DISMISSED_KEY = 'holidayBannerDismissed'
/** Separate from the key above: hiding the Christmas ambience is a "too much motion for me" choice, not the same as having already read a Farmers' Day card, the two must never share one flag. */
const AMBIENCE_HIDDEN_KEY = 'holidayAmbienceHidden'

/**
 * One place that decides which seasonal touch, if any, the public storefront
 * shows right now, see `activeHoliday`. Public storefront only, same
 * reasoning as `SiteNoticeModal`: an agent or admin mid-shift doesn't need a
 * seasonal flourish, a guest browsing for a data bundle might enjoy one.
 */
function SeasonalEffects() {
  const location = useLocation()
  const previewKey = new URLSearchParams(location.search).get('preview')
  const holiday = activeHoliday(new Date(), previewKey)
  if (!holiday) return null
  const previewing = Boolean(previewKey)
  return (
    <>
      {/* `key` forces a fresh mount (and fresh random particles) when
          switching between holidays via `?preview=`, not just on a real
          date change. */}
      {holiday.kind === 'ambient' ? (
        <SeasonalAmbience key={holiday.key} holiday={holiday} previewing={previewing} />
      ) : (
        <HolidayPopup holiday={holiday} />
      )}
      {previewing && <HolidayPreviewSwitcher current={holiday.key} />}
    </>
  )
}

/**
 * Preview only (`?preview=`): step through every occasion in calendar order
 * without retyping the link, previous/next or the arrow keys, wrapping at
 * either end. Takes the place of the ambience's own close button, which
 * real visitors still get.
 */
function HolidayPreviewSwitcher({ current }: { current: string }) {
  const location = useLocation()
  const navigate = useNavigate()
  const index = Math.max(
    0,
    HOLIDAYS.findIndex((h) => h.key === current),
  )

  const go = (step: number) => {
    const next = HOLIDAYS[(index + step + HOLIDAYS.length) % HOLIDAYS.length]
    const params = new URLSearchParams(location.search)
    params.set('preview', next.key)
    navigate(`${location.pathname}?${params.toString()}`, { replace: true })
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName))) return
      if (event.key === 'ArrowRight') go(1)
      if (event.key === 'ArrowLeft') go(-1)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  })

  return (
    <div className="fixed top-20 right-3 z-30 flex items-center gap-1 rounded-full border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 p-1 shadow-sm backdrop-blur">
      <button
        type="button"
        onClick={() => go(-1)}
        aria-label="Previous holiday"
        className="rounded-full p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100"
      >
        <ChevronLeftIcon className="size-4" />
      </button>
      <span className="max-w-[42vw] truncate px-1 text-xs font-semibold text-slate-700 dark:text-slate-200 sm:max-w-none" aria-live="polite">
        {HOLIDAYS[index].label}
        <span className="ml-1.5 font-normal text-slate-400 tabular">
          {index + 1}/{HOLIDAYS.length}
        </span>
      </span>
      <button
        type="button"
        onClick={() => go(1)}
        aria-label="Next holiday"
        className="rounded-full p-1.5 text-slate-500 dark:text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-100"
      >
        <ChevronLeftIcon className="size-4 rotate-180" />
      </button>
      {/* Plays the completed-purchase burst without buying anything. Does
          nothing on the solemn days, they have no `momentSpec`. */}
      {momentSpec(HOLIDAYS[index].ambience) && (
        <button
          type="button"
          onClick={() => celebrate(window.innerWidth / 2, window.innerHeight * 0.45)}
          className="rounded-full bg-brand-700 px-2.5 py-1 text-xs font-semibold text-white hover:bg-brand-800"
        >
          Celebrate
        </button>
      )}
    </div>
  )
}

/**
 * A small corner card, on brand for the occasion by itself, deliberately NOT
 * a theme swap: the storefront's own colors never change underneath it.
 */
function HolidayPopup({ holiday }: { holiday: HolidayTheme }) {
  const [dismissed, setDismissed] = useState<string | null>(null)

  useEffect(() => {
    try {
      setDismissed(sessionStorage.getItem(HOLIDAY_DISMISSED_KEY))
    } catch {
      // Private browsing or storage disabled, fail open: shows every time,
      // never worse than that.
    }
  }, [])

  if (dismissed === holiday.key) return null

  const dismiss = () => {
    setDismissed(holiday.key)
    try {
      sessionStorage.setItem(HOLIDAY_DISMISSED_KEY, holiday.key)
    } catch {
      // Nothing to persist against, worst case this shows again next time.
    }
  }

  return (
    <div className="pointer-events-none fixed inset-x-3 bottom-3 z-40 flex justify-center sm:inset-x-auto sm:left-4 sm:bottom-4 sm:justify-start">
      <div
        className={cn(
          'pointer-events-auto flex max-w-xs items-start gap-2.5 rounded-2xl border p-3.5 shadow-lg',
          holiday.accent,
        )}
      >
        <span className="text-2xl leading-none" aria-hidden="true">
          {holiday.emoji}
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{holiday.label}</p>
          <p className="mt-0.5 text-sm opacity-90">{holiday.message}</p>
        </div>
        <button
          type="button"
          onClick={dismiss}
          aria-label="Dismiss"
          className="relative -mt-0.5 -mr-0.5 shrink-0 self-start rounded p-1 opacity-60 before:absolute before:-inset-2.5 before:content-[''] hover:opacity-100"
        >
          <XIcon className="size-4" />
        </button>
      </div>
    </div>
  )
}

/** One particle's own randomized look and timing, picked once per mount, never recomputed on re-render. */
interface ParticleInstance {
  id: string
  shape: ParticleShape
  motion: ParticleMotion
  color: string
  glow: boolean
  leftPercent: number
  topPercent: number
  size: number
  opacity: number
  durationS: number
  delayS: number
  /** 0 far away, 1 right up close: drives size, opacity and speed together, which is what gives the scene real depth instead of one flat sheet of identical particles. */
  depth: number
}

/** Seconds for one full pass at middle depth; near particles move faster, far ones slower. */
const MOTION_DURATION: Record<ParticleMotion, [number, number]> = {
  fall: [10, 18],
  blow: [9, 16],
  flutter: [8, 14],
  drift: [11, 19],
  twinkle: [2.4, 5],
  rise: [12, 20],
  streak: [5, 8.5],
}

function between(min: number, max: number): number {
  return min + Math.random() * (max - min)
}

function pick<T>(items: T[]): T {
  return items[Math.floor(Math.random() * items.length)]
}

function buildParticles(layers: ParticleLayer[]): ParticleInstance[] {
  const out: ParticleInstance[] = []
  layers.forEach((layer, layerIndex) => {
    for (let i = 0; i < layer.count; i++) {
      const depth = Math.random()
      const base = between(...MOTION_DURATION[layer.motion])
      const durationS = layer.motion === 'twinkle' ? base : base / (0.7 + 0.6 * depth)
      out.push({
        id: `${layerIndex}-${i}`,
        shape: layer.shape,
        motion: layer.motion,
        color: pick(layer.colors),
        glow: layer.glow ?? false,
        // The wind carries `blow` far to the right over one pass, so it
        // starts further left to still cover the whole width.
        leftPercent: layer.motion === 'blow' ? between(-35, 95) : between(0, 100),
        topPercent: layer.motion === 'streak' ? between(8, 85) : between(4, 92),
        size: layer.size[0] + depth * (layer.size[1] - layer.size[0]),
        opacity: 0.35 + 0.6 * depth,
        durationS,
        // Negative, so the scene is already mid-motion on page load rather
        // than every particle starting from the top edge at once.
        delayS: -Math.random() * durationS,
        depth,
      })
    }
  })
  // Far ones first, so the near ones paint over them.
  return out.sort((a, b) => a.depth - b.depth)
}

function AmbienceParticle({ particle: p }: { particle: ParticleInstance }) {
  const style: CSSProperties = {
    left: `${p.leftPercent}%`,
    width: p.size,
    height: p.size,
    animationDuration: `${p.durationS}s`,
    animationDelay: `${p.delayS}s`,
  }
  if (p.motion === 'twinkle' || p.motion === 'streak') style.top = `${p.topPercent}%`
  // Starts just below the bottom edge and lifts; its fade in and out is the
  // keyframe's own, peaking at this particle's opacity.
  if (p.motion === 'rise') {
    style.top = '100%'
    ;(style as Record<string, unknown>)['--p-opacity'] = p.opacity
  } else {
    style.opacity = p.opacity
  }

  const className = `ambience-particle motion-${p.motion} shape-${p.shape}`

  if (p.shape === 'dot') {
    return (
      <span
        className={className}
        style={{
          ...style,
          background: p.color,
          boxShadow: p.glow ? `0 0 ${p.size * 2.5}px ${p.size / 2}px ${p.color}` : undefined,
        }}
      />
    )
  }
  if (p.shape === 'confetti') {
    return (
      <span
        className={className}
        style={{ ...style, width: p.size * 0.45, background: `linear-gradient(135deg, ${p.color} 55%, ${p.color}b3)` }}
      />
    )
  }
  if (p.shape === 'gust') {
    return (
      <span
        className={className}
        style={{ ...style, left: 0, height: 1.5, background: `linear-gradient(90deg, transparent, ${p.color}, transparent)` }}
      />
    )
  }
  const Glyph = SHAPE_ICONS[p.shape]
  return (
    <span
      className={className}
      style={{
        ...style,
        color: p.color,
        filter: p.glow ? `drop-shadow(0 0 ${Math.max(3, p.size / 3)}px ${p.color})` : undefined,
      }}
    >
      {Glyph && <Glyph width="100%" height="100%" />}
    </span>
  )
}

interface BurstInstance {
  id: number
  leftPercent: number
  topPercent: number
  color: string
  radius: number
  cycleS: number
  delayS: number
}

function buildBursts(spec: { colors: string[]; count: number }): BurstInstance[] {
  return Array.from({ length: spec.count }, (_, id) => {
    const cycleS = between(5, 8.5)
    return {
      id,
      leftPercent: between(10, 90),
      topPercent: between(10, 45),
      color: pick(spec.colors),
      radius: between(45, 85),
      cycleS,
      delayS: -between(0, cycleS),
    }
  })
}

const SPARKS_PER_BURST = 14

/** One firework: a flash at the center and a ring of sparks flying out, then dark until its next cycle. */
function FireworkBurst({ burst: b }: { burst: BurstInstance }) {
  const timing = { animationDuration: `${b.cycleS}s`, animationDelay: `${b.delayS}s` }
  return (
    <div className="ambience-burst" style={{ left: `${b.leftPercent}%`, top: `${b.topPercent}%` }}>
      <span className="burst-flash" style={{ ...timing, background: `radial-gradient(circle, ${b.color}, transparent 70%)` }} />
      {Array.from({ length: SPARKS_PER_BURST }, (_, i) => (
        <span
          key={i}
          className="burst-spark"
          style={
            {
              ...timing,
              '--a': `${(360 / SPARKS_PER_BURST) * i}deg`,
              '--r': `${b.radius}px`,
              background: `linear-gradient(to top, transparent, ${b.color})`,
              boxShadow: `0 0 6px ${b.color}`,
            } as CSSProperties
          }
        />
      ))}
    </div>
  )
}

/** The light the whole scene sits in, see the `atmo-*` classes in index.css. */
function AtmosphereLayer({ atmosphere }: { atmosphere: Atmosphere }) {
  const vars: Record<string, string> = {}
  if (atmosphere.kind === 'tricolor') {
    ;[vars['--c1'], vars['--c2'], vars['--c3']] = atmosphere.colors
  }
  if (atmosphere.kind === 'candle') vars['--c1'] = atmosphere.color
  return <div aria-hidden="true" className={`ambience-atmo atmo-${atmosphere.kind}`} style={vars as CSSProperties} />
}

/**
 * One holiday's full-page atmosphere instead of a popup, see `AmbienceScene`.
 * Entirely decorative, `pointer-events-none` throughout and `aria-hidden`,
 * so it can never sit between a buyer and the Buy button underneath it, and
 * `prefers-reduced-motion` (see index.css) already turns every animation
 * here into a single static frame for anyone who asked for less motion.
 *
 * The light sits at `z-15` and the particles at `z-20`, both below the
 * sticky header (`z-30`) and any popup or toast (`z-40`/`z-50`), so the
 * scene drifts behind the header's own blur rather than over it.
 */
function SeasonalAmbience({ holiday, previewing }: { holiday: HolidayTheme; previewing: boolean }) {
  const scene = holiday.ambience
  const [hidden, setHidden] = useState<string | null>(null)
  const particles = useState(() => (scene ? buildParticles(scene.layers) : []))[0]
  const bursts = useState(() => (scene?.bursts ? buildBursts(scene.bursts) : []))[0]
  const moment = momentSpec(scene)

  useEffect(() => {
    try {
      setHidden(sessionStorage.getItem(AMBIENCE_HIDDEN_KEY))
    } catch {
      // Private browsing or storage disabled, fail open: shows every time,
      // never worse than that.
    }
  }, [])

  // A preview always shows, even for a scene this browser hid earlier.
  if (!scene || (!previewing && hidden === holiday.key)) return null

  const hide = () => {
    setHidden(holiday.key)
    try {
      sessionStorage.setItem(AMBIENCE_HIDDEN_KEY, holiday.key)
    } catch {
      // Nothing to persist against, worst case this shows again next time.
    }
  }

  return (
    <>
      {scene.tint && <SeasonalTint tint={scene.tint} />}
      {scene.atmosphere && <AtmosphereLayer atmosphere={scene.atmosphere} />}
      {scene.decor?.map((decor) => <SeasonalDecor key={decor.kind} decor={decor} />)}
      {scene.trim && <HeaderTrim trim={scene.trim} />}
      {moment && <SeasonalMomentHost spec={moment} />}
      {(particles.length > 0 || bursts.length > 0) && (
        <div aria-hidden="true" className="pointer-events-none fixed inset-0 z-20 overflow-hidden">
          {bursts.map((burst) => (
            <FireworkBurst key={burst.id} burst={burst} />
          ))}
          {particles.map((particle) => (
            <AmbienceParticle key={particle.id} particle={particle} />
          ))}
        </div>
      )}
      {!previewing && (
        <button
          type="button"
          onClick={hide}
          className="fixed top-20 right-3 z-30 rounded-full border border-slate-200 dark:border-slate-700 bg-white/90 dark:bg-slate-900/90 p-2 text-slate-500 dark:text-slate-400 shadow-sm backdrop-blur hover:text-slate-800 dark:hover:text-slate-100"
          aria-label={`Turn off the ${holiday.label} effect`}
          title={`Turn off the ${holiday.label} effect`}
        >
          <XIcon className="size-4" />
        </button>
      )}
    </>
  )
}

export function PublicFooter() {
  const shopPath = useShopPath()
  const registerPath = useRegisterPath()

  return (
    <footer className="mt-16 border-t border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950">
      <div className="mx-auto grid max-w-6xl gap-8 px-4 py-10 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Logo />
          <p className="mt-3 max-w-xs text-sm text-slate-500 dark:text-slate-400">
            Data bundles, airtime, voice and SMS bundles, MTN AFA registration and result checkers
            delivered quickly.
          </p>
        </div>
        <FooterColumn
          title="Shop"
          links={[
            ['Data bundles', shopPath('/shop')],
            ['Airtime', shopPath('/shop')],
            ['Result checkers', shopPath('/checkers')],
            ['Track an order', shopPath('/track')],
            ['Report a problem', shopPath('/support')],
          ]}
        />
        <FooterColumn
          title="Agents"
          links={[
            ['Become an agent', registerPath],
            ['Log in', shopPath('/login')],
          ]}
        />
        <FooterColumn
          title="Legal"
          links={[
            ['Terms of Service', shopPath('/terms')],
            ['Privacy Policy', shopPath('/privacy')],
            ['Refund Policy', shopPath('/refunds')],
            ['Cookies and storage', shopPath('/cookies')],
            ['Your data requests', shopPath('/data-request')],
            ['Contact', shopPath('/contact')],
          ]}
        />
      </div>
      <div className="border-t border-slate-200 dark:border-slate-700 px-4 py-5">
        <div className="mx-auto max-w-6xl space-y-2 text-xs text-slate-500 dark:text-slate-400">
          {/* NFR-7.1 */}
          <p>
            JKBK DATA HUB is an independent reseller. We are not affiliated with, endorsed by, or
            acting on behalf of WAEC, MTN, Telecel or AirtelTigo.
          </p>
          {/* NFR-7.2 */}
          <p>
            Personal data is handled in line with Ghana&apos;s Data Protection Act, 2012 (Act 843)
            and is shared only as needed to fulfil your order.
          </p>
          {(BUSINESS.legalName || BUSINESS.registrationNumber || BUSINESS.address) && (
            <p>
              {[
                BUSINESS.legalName,
                BUSINESS.registrationNumber && `Reg. no. ${BUSINESS.registrationNumber}`,
                BUSINESS.address,
              ]
                .filter(Boolean)
                .join(', ')}
            </p>
          )}
          <p className="pt-1">© 2026 JKBK DATA HUB. All rights reserved.</p>
          <p>
            Want an app like this built?{' '}
            <a
              href="mailto:ashertettehabotsi@gmail.com?subject=App%20development%20enquiry"
              className="underline underline-offset-2 hover:text-slate-700 dark:hover:text-slate-200"
            >
              ashertettehabotsi@gmail.com
            </a>
          </p>
        </div>
      </div>
    </footer>
  )
}

function FooterColumn({ title, links }: { title: string; links: [string, string][] }) {
  return (
    <div>
      <p className="text-sm font-semibold text-slate-800 dark:text-slate-100">{title}</p>
      <ul className="mt-3 space-y-2 text-sm">
        {links.map(([label, to]) => (
          <li key={label}>
            <Link to={to} className="text-slate-500 dark:text-slate-400 hover:text-brand-700">
              {label}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  )
}

// ─── Toasts (FR-7.1, FR-7.2 on-screen half) ─────────────────────────────────

export function ToastHost() {
  const { toasts, dismissToast } = useStore()

  const spoken = (t: Toast) => [t.title, t.detail].filter(Boolean).join('. ')

  return (
    <>
      {/*
        The live regions are always in the DOM, even with nothing to say.
        A region created at the same moment as its content is frequently missed
        by screen readers, so announcements would be silently dropped, exactly
        the messages that confirm money moved.

        Errors go in an assertive region (interrupt), everything else polite.
        The visual toasts below are aria-hidden so nothing is read twice.
      */}
      <div aria-live="assertive" aria-atomic="false" className="sr-only">
        {toasts.filter((t) => t.tone === 'error').map((t) => (
          <p key={t.id}>{spoken(t)}</p>
        ))}
      </div>
      <div aria-live="polite" aria-atomic="false" className="sr-only">
        {toasts.filter((t) => t.tone !== 'error').map((t) => (
          <p key={t.id}>{spoken(t)}</p>
        ))}
      </div>

      {toasts.length > 0 && <VisualToasts toasts={toasts} onDismiss={dismissToast} />}
    </>
  )
}

function VisualToasts({
  toasts,
  onDismiss,
}: {
  toasts: Toast[]
  onDismiss: (id: number) => void
}) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-x-3 top-3 z-50 flex flex-col gap-2 sm:inset-x-auto sm:right-4 sm:bottom-4 sm:top-auto sm:w-80"
    >
      {toasts.map((toast) => (
        <div
          key={toast.id}
          className={cn(
            'pointer-events-auto flex gap-2.5 rounded-xl border p-3.5 shadow-lg',
            toast.tone === 'success' && 'border-emerald-200 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-300',
            toast.tone === 'error' && 'border-red-200 dark:border-red-800 bg-red-50 dark:bg-red-950/40 text-red-900 dark:text-red-300',
            toast.tone === 'info' && 'border-sky-200 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/40 text-sky-900 dark:text-sky-300',
          )}
        >
          <span className="mt-0.5 shrink-0">
            {toast.tone === 'success' ? (
              <CheckIcon className="size-4.5" />
            ) : toast.tone === 'error' ? (
              <AlertIcon className="size-4.5" />
            ) : (
              <AlertIcon className="size-4.5" />
            )}
          </span>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold">{toast.title}</p>
            {toast.detail && <p className="mt-0.5 text-sm opacity-90">{toast.detail}</p>}
          </div>
          <button
            type="button"
            onClick={() => onDismiss(toast.id)}
            aria-label="Dismiss"
            // `before:-inset-2.5` widens the actual tap target to the app's
            // 44px minimum without growing the visible icon or its spacing.
            className="pointer-events-auto relative -mt-0.5 -mr-0.5 shrink-0 self-start rounded p-1 opacity-60 before:absolute before:-inset-2.5 before:content-[''] hover:opacity-100"
          >
            <XIcon className="size-4" />
          </button>
        </div>
      ))}
    </div>
  )
}
