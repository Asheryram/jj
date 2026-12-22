import { TourProvider } from './tours/TourProvider'
import { useEffect, useState, type ReactNode } from 'react'
import { BrowserRouter, Link, Route, Routes, useLocation } from 'react-router-dom'
import { StoreProvider, useStore } from './state/store'
import { BrandingProvider } from './state/branding'
import { ThemeProvider } from './lib/theme'
import { LicenseProvider } from './state/license'
import { PauseGate } from './components/license'
import { SITE_ORIGIN } from './lib/origin'
import { api } from './lib/api'
import { AnalyticsShell, AppShell, PublicShell, RequireAuth } from './components/layout'
import RouteMeta from './components/RouteMeta'
import { Button, Card, EmptyState, Spinner } from './components/ui'
import { AlertIcon, SearchIcon } from './components/icons'

import Home from './pages/Home'
import Info from './pages/Info'
import { Contact, CookiePolicy, DataRequest, Privacy, RefundPolicy, Terms } from './pages/Legal'
import Login from './pages/Login'
import Register from './pages/Register'
import Shop from './pages/Shop'
import Storefront from './pages/Storefront'
import Checkers from './pages/Checkers'
import Buy from './pages/Buy'
import Track from './pages/Track'
import Support from './pages/Support'

import Dashboard from './pages/app/Dashboard'
import Earnings from './pages/app/Earnings'
import Orders from './pages/app/Orders'
import Pricing from './pages/app/Pricing'
import Referrals from './pages/app/Referrals'
import ShopBranding from './pages/app/ShopBranding'
import AwaitingApproval from './pages/app/AwaitingApproval'
import Reports from './pages/app/Reports'
import Withdrawals from './pages/app/Withdrawals'
import Assistant from './pages/app/Assistant'
import Feedback from './pages/app/Feedback'
import Announcements from './pages/app/Announcements'

import Overview from './pages/admin/Overview'
import Finance from './pages/admin/Finance'
import AdminOrders from './pages/admin/AdminOrders'
import BuyAnySupplier from './pages/admin/BuyAnySupplier'
import Treasury from './pages/admin/Treasury'
import Today from './pages/admin/Today'
import Users from './pages/admin/Users'
import CostPrices from './pages/admin/CostPrices'
import CatalogueAccuracy from './pages/admin/CatalogueAccuracy'
import FloatRisk from './pages/admin/FloatRisk'
import FloatCorrections from './pages/admin/FloatCorrections'
import AdminWithdrawals from './pages/admin/AdminWithdrawals'
import NumberApprovals from './pages/admin/NumberApprovals'
import PaymentReturn from './pages/PaymentReturn'
import SetPassword from './pages/SetPassword'
import ForgotPassword from './pages/ForgotPassword'
import Refunds from './pages/admin/Refunds'
import NeedsAttention from './pages/admin/NeedsAttention'
import BuyerNumbers from './pages/admin/BuyerNumbers'
import BrandingReview from './pages/admin/BrandingReview'
import BrandingRequests from './pages/admin/BrandingRequests'
import Team from './pages/admin/Team'
import SupportTeam from './pages/admin/SupportTeam'
import DeskInbox from './pages/desk/Inbox'
import DeskTicket from './pages/desk/Ticket'
import DomainRequests from './pages/admin/DomainRequests'
import Settings from './pages/admin/Settings'
import AdminFeedback from './pages/admin/AdminFeedback'
import AdminAnnouncements from './pages/admin/AdminAnnouncements'
import ComposeAnnouncement from './pages/admin/ComposeAnnouncement'
import ReceivedAnnouncements from './pages/admin/ReceivedAnnouncements'
import Analytics from './pages/admin/Analytics'
import Subscriptions from './pages/admin/Subscriptions'

/**
 * Decides whose branding the current page wears.
 *
 * Read from the URL, deliberately NOT from the store's `sellerCode`. That value
 * is sticky by design, it lives in sessionStorage so a buyer who arrives through
 * an agent's link keeps buying from that agent as they move around, and theming
 * from it meant an admin who had once opened an agent's shop kept the agent's
 * colours on their own admin pages for the rest of the session.
 *
 * So: only `/s/<code>` paths wear an agent's brand. The admin screens, the agent
 * dashboard and the platform's own storefront are the platform's, whatever link
 * somebody arrived by. `forceCode` extends the same rule to an agent's own
 * custom domain, where there is no `/s/<code>` in the URL to key off at all:
 * the domain itself IS the shop, so the public storefront on it wears that
 * agent's brand.
 *
 * Still only the PUBLIC storefront, though, `/admin` is excluded from
 * `forceCode` for exactly the reason the paragraph above exists: logging into
 * the platform's own admin screens from inside someone's custom domain
 * (perfectly normal, `/login` is reachable from any shop) must not leave
 * them wearing that agent's colours for the rest of the session. Confirmed
 * live: without this, an admin who logged in from an agent's domain saw that
 * agent's name and colour on `/admin/branding`.
 *
 * `/app` is different: it is a signed-in agent's OWN dashboard, so it wears
 * THEIR OWN approved branding whenever they are one, never the domain
 * they happen to be standing on. An agent logged into their own `/app` from
 * a colleague's shop link should see their own shop name there, not the
 * colleague's and not the platform's.
 */
function ShopTheme({ children, forceCode = null }: { children: ReactNode; forceCode?: string | null }) {
  const { pathname } = useLocation()
  const { session } = useStore()
  const pathCode = pathname.match(/^\/s\/([^/]+)/)?.[1] ?? null

  const shopCode = pathCode
    ? decodeURIComponent(pathCode)
    : pathname.startsWith('/admin')
      ? null
      : pathname.startsWith('/app')
        ? (session?.role === 'agent' ? session.referralCode : null)
        : forceCode

  return <BrandingProvider sellerCode={shopCode}>{children}</BrandingProvider>
}

/**
 * Hosts that are this app itself, never an agent's custom domain, resolving
 * against the API for one of these would be pure waste on every single load.
 *
 * Matched against `SITE_ORIGIN` (see `lib/origin.ts`) rather than a hardcoded
 * production domain: with `VITE_SITE_ORIGIN` unset, `SITE_ORIGIN` falls back to
 * `window.location.origin`, so this is trivially true and resolution stays off
 * everywhere, dev, previews, anywhere the env var has not been deliberately
 * set to the real domain. Custom-domain resolution is opt-in, not a default
 * that a forgotten env var could silently switch on somewhere unexpected.
 */
const TUNNEL_HOST = /^[a-z0-9-]+\.(ngrok-free\.(app|dev)|ngrok\.(app|io)|trycloudflare\.com|loca\.lt|serveo\.net)$/i

function isPlatformHost(hostname: string): boolean {
  if (hostname === 'localhost' || hostname === '127.0.0.1') return true
  if (hostname.endsWith('.vercel.app')) return true
  if (TUNNEL_HOST.test(hostname)) return true
  try {
    return hostname === new URL(SITE_ORIGIN).hostname
  } catch {
    return false
  }
}

type DomainState =
  | { kind: 'platform' }
  | { kind: 'loading' }
  | { kind: 'resolved'; code: string }
  | { kind: 'unresolved' }

/**
 * Is this page loading on an agent's own domain, and if so, whose shop is it?
 *
 * Deliberately its own hook, run before `StoreProvider` even mounts, the
 * result decides whether the ordinary app renders at all, or a domain that
 * resolved to nobody shows a plain "not set up" page instead.
 */
function useCustomDomain(): DomainState {
  const [state, setState] = useState<DomainState>(() =>
    isPlatformHost(window.location.hostname) ? { kind: 'platform' } : { kind: 'loading' },
  )

  useEffect(() => {
    if (state.kind !== 'loading') return
    let live = true
    api
      .resolveDomain(window.location.hostname)
      .then(({ code }) => live && setState(code ? { kind: 'resolved', code } : { kind: 'unresolved' }))
      .catch(() => live && setState({ kind: 'unresolved' }))
    return () => {
      live = false
    }
  }, [state.kind])

  return state
}

/**
 * Puts a custom domain's agent into the store, the same way `Storefront` does
 * for a `/s/<code>` visit, everything downstream (pricing, the referral
 * chain) already reads `sellerCode` from there, not from the URL, so nothing
 * else needs to know this page was reached by domain rather than by path.
 */
function CustomDomainSeller({ code }: { code: string }) {
  const { sellerCode, setSellerCode } = useStore()
  useEffect(() => {
    if (sellerCode !== code) setSellerCode(code)
  }, [code, sellerCode, setSellerCode])
  return null
}

function DomainNotConfigured() {
  return (
    <div className="flex min-h-dvh items-center justify-center px-4">
      <Card className="max-w-md text-center">
        <EmptyState
          icon={<AlertIcon className="size-6" />}
          title="This domain is not set up yet"
          detail="It is not currently pointed at an active shop. If this is your domain, check its status where you requested it."
        />
      </Card>
    </div>
  )
}

export default function App() {
  const domain = useCustomDomain()

  if (domain.kind === 'loading') {
    return (
      <ThemeProvider>
        <div className="flex min-h-dvh items-center justify-center px-4" role="status" aria-live="polite">
          <Spinner className="size-8 text-brand-600" />
        </div>
      </ThemeProvider>
    )
  }

  if (domain.kind === 'unresolved') {
    return (
      <ThemeProvider>
        <DomainNotConfigured />
      </ThemeProvider>
    )
  }

  const customDomainCode = domain.kind === 'resolved' ? domain.code : null

  return (
    <ThemeProvider>
    <StoreProvider>
      <Boot>
        {customDomainCode && <CustomDomainSeller code={customDomainCode} />}
        <LicenseProvider>
        <BrowserRouter>
        {/* Inside the router because it themes from the /s/<code> route, and
            inside the store because that is what resolves the code. */}
        <ShopTheme forceCode={customDomainCode}>
        <RouteMeta />
        <TourProvider>
        <Routes>
          {/* Public storefront, buyable without an account (FR-4.8) */}
          <Route element={<PublicShell />}>
            {/* The front door is the shop itself, buying is never a page away. */}
            <Route path="/" element={<PauseGate kind="browse"><Home /></PauseGate>} />
            <Route path="/login" element={<Login />} />
            <Route path="/register" element={<PauseGate kind="signup"><Register /></PauseGate>} />
            <Route path="/shop" element={<PauseGate kind="browse"><Shop /></PauseGate>} />
            <Route path="/checkers" element={<PauseGate kind="browse"><Checkers /></PauseGate>} />
            <Route path="/track" element={<Track />} />
            <Route path="/privacy" element={<Privacy />} />
            <Route path="/terms" element={<Terms />} />
            <Route path="/refunds" element={<RefundPolicy />} />
            <Route path="/cookies" element={<CookiePolicy />} />
            <Route path="/data-request" element={<DataRequest />} />
            <Route path="/contact" element={<Contact />} />
            {/* Public: a guest buyer with a problem has no account to sign in to. */}
            <Route path="/support" element={<Support />} />
            {/* Where Paystack sends the customer back to. Public: a guest paying
                with Mobile Money has no account, and the reference in the URL is
                checked with Paystack rather than believed. */}
            <Route path="/pay/return" element={<PaymentReturn />} />
            {/* Public: the holder of a one-time link is not signed in yet, and
                the token is what authorises them. */}
            <Route path="/set-password" element={<SetPassword />} />
            <Route path="/forgot-password" element={<ForgotPassword />} />
            {/* A guest must be able to complete a purchase (FR-4.8) */}
            <Route path="/buy/:productId" element={<PauseGate kind="buy"><Buy /></PauseGate>} />

            {/*
              An agent's sell link (FR-5.7), and the whole shop beneath it.

              The same pages as above, mounted a second time under `/s/:code`, so
              a buyer in an agent's shop keeps the agent in the URL as they move
              around. The pages are identical, `Storefront` only puts the code
              into the store, and prices resolve from there. Nothing is
              duplicated but the route table.
            */}
            <Route path="/s/:code" element={<Storefront />}>
              <Route index element={<PauseGate kind="browse"><Home /></PauseGate>} />
              <Route path="shop" element={<PauseGate kind="browse"><Shop /></PauseGate>} />
              <Route path="checkers" element={<PauseGate kind="browse"><Checkers /></PauseGate>} />
              <Route path="track" element={<Track />} />
            <Route path="privacy" element={<Privacy />} />
            <Route path="terms" element={<Terms />} />
            <Route path="refunds" element={<RefundPolicy />} />
            <Route path="cookies" element={<CookiePolicy />} />
            <Route path="data-request" element={<DataRequest />} />
            <Route path="contact" element={<Contact />} />
            <Route path="support" element={<Support />} />
              <Route path="buy/:productId" element={<PauseGate kind="buy"><Buy /></PauseGate>} />
              {/* Where Paystack sends a buyer back to, when they paid from
                  inside this shop, the backend builds this URL itself from
                  the order's own seller code (see PaymentsService.callbackUrl),
                  so it only ever appears here for a real completed checkout. */}
              <Route path="pay/return" element={<PaymentReturn />} />
              {/* An agent or admin using their own shop link still needs to log
                  in, reset a password or set one from inside it, the URL
                  should say so, not silently drop back to the platform's own
                  path. This matters beyond tidiness: once an agent's own
                  domain points at /s/<code>, nothing outside that path is
                  reachable from it at all. */}
              <Route path="login" element={<Login />} />
              <Route path="register" element={<PauseGate kind="signup"><Register /></PauseGate>} />
              <Route path="forgot-password" element={<ForgotPassword />} />
              <Route path="set-password" element={<SetPassword />} />
            </Route>
          </Route>

          {/* Signed-in area, customers and agents (FR-1.5, NFR-2.5).
              Checkout deliberately stays on the public shell above so that one
              code path serves guests and account holders alike. */}
          <Route element={<RequireAuth />}>
            <Route element={<AppShell />}>
              <Route path="/app" element={<Dashboard />} />
              <Route path="/app/orders" element={<Orders />} />
              <Route path="/app/reports" element={<Reports />} />

              {/* No wallet route. Customer accounts are not created any more, and
                  top-ups are closed, so the page could only ever refuse. The
                  Wallet screen and its ledger stay in the codebase for the day
                  holding customer balances is worth the reconciliation. */}

              {/* Agent-only surfaces */}
              <Route element={<RequireAuth role="agent" />}>
                <Route path="/app/earnings" element={<Earnings />} />
                <Route path="/app/pricing" element={<Pricing />} />
                <Route path="/app/shop-look" element={<ShopBranding />} />
              <Route path="/app/status" element={<AwaitingApproval />} />
                <Route path="/app/referrals" element={<Referrals />} />
                <Route path="/app/withdrawals" element={<Withdrawals />} />
                <Route path="/app/assistant" element={<Assistant />} />
                <Route path="/app/feedback" element={<Feedback />} />
                <Route path="/app/announcements" element={<Announcements />} />
              </Route>
            </Route>
          </Route>

          {/* Staff only, the "what can I do" guide. Not for customers: they
              never navigate anything more complex than a checkout, and a
              guest reaching it would see a page with nothing they can act on. */}
          <Route element={<RequireAuth roles={['admin', 'agent']} />}>
            <Route element={<AppShell />}>
              <Route path="/info" element={<Info />} />
            </Route>
          </Route>

          {/* The support inbox: support staff, and admins who oversee it. A
              support account is kept here by `RequireAuth` and cannot reach
              any other signed-in screen. */}
          <Route element={<RequireAuth roles={['support', 'admin']} />}>
            <Route element={<AppShell />}>
              <Route path="/desk" element={<DeskInbox />} />
              <Route path="/desk/:id" element={<DeskTicket />} />
            </Route>
          </Route>

          {/* Admin, James only */}
          <Route element={<RequireAuth role="admin" />}>
            <Route element={<AppShell />}>
              <Route path="/admin" element={<Overview />} />
              <Route path="/admin/finance" element={<Finance />} />
              <Route path="/admin/treasury" element={<Treasury />} />
              <Route path="/admin/today" element={<Today />} />
              <Route path="/admin/orders" element={<AdminOrders />} />
              <Route path="/admin/buy" element={<BuyAnySupplier />} />
              <Route path="/admin/users" element={<Users />} />
              <Route path="/admin/prices" element={<CostPrices />} />
              <Route path="/admin/catalogue-accuracy" element={<CatalogueAccuracy />} />
              <Route path="/admin/float-risk" element={<FloatRisk />} />
              <Route path="/admin/withdrawals" element={<AdminWithdrawals />} />
              <Route path="/admin/approvals" element={<NumberApprovals />} />
              <Route path="/admin/refunds" element={<Refunds />} />
              <Route path="/admin/needs-attention" element={<NeedsAttention />} />
              <Route path="/admin/numbers" element={<BuyerNumbers />} />
              <Route path="/admin/branding" element={<BrandingReview />} />
              <Route path="/admin/branding-requests" element={<BrandingRequests />} />
              <Route path="/admin/feedback" element={<AdminFeedback />} />
              <Route path="/admin/announcements" element={<AdminAnnouncements />} />
              <Route path="/admin/announcements/new" element={<ComposeAnnouncement />} />
              <Route path="/admin/announcements/received" element={<ReceivedAnnouncements />} />
              <Route path="/admin/subscriptions" element={<Subscriptions />} />
              <Route path="/admin/team" element={<Team />} />
              <Route path="/admin/support-team" element={<SupportTeam />} />
              <Route path="/admin/domains" element={<DomainRequests />} />
              <Route path="/admin/settings" element={<Settings />} />
              <Route path="/admin/assistant" element={<Assistant />} />
            </Route>
          </Route>

          {/* Superadmin only, not admin: correcting a logged capital movement
              changes what "Your profit"/"Free to withdraw now" show
              elsewhere, one step more sensitive than logging a fresh one. */}
          <Route element={<RequireAuth role="superadmin" />}>
            <Route element={<AppShell />}>
              <Route path="/admin/finance/float-corrections" element={<FloatCorrections />} />
            </Route>
          </Route>

          {/* Its own shell on purpose, not nested in AppShell: it reads a
              completely separate warehouse database, computed on a schedule,
              and is meant to feel like its own dashboard rather than one
              more admin page, hence no shared sidebar/nav here. */}
          <Route element={<RequireAuth role="admin" />}>
            <Route element={<AnalyticsShell />}>
              <Route path="/analytics" element={<Analytics />} />
            </Route>
          </Route>

            <Route path="*" element={<NotFound />} />
          </Routes>
        </TourProvider>
        </ShopTheme>
        </BrowserRouter>
        </LicenseProvider>
      </Boot>
    </StoreProvider>
    </ThemeProvider>
  )
}

/**
 * Holds the app back until the catalogue has loaded, and says so plainly if the
 * API cannot be reached.
 *
 * Worth a gate of its own rather than a spinner per page: without the catalogue
 * there are no products and no referral chain, so every price on every screen
 * would render as zero. A shop quoting GHS 0.00 is a worse failure than a shop
 * that admits it is offline, because somebody will try to buy at that price.
 */
function Boot({ children }: { children: ReactNode }) {
  const { ready, offline, reconnect } = useStore()

  if (!ready) {
    return (
      <div
        className="flex min-h-dvh items-center justify-center px-4"
        role="status"
        aria-live="polite"
      >
        <div className="text-center">
          <Spinner className="mx-auto size-8 text-brand-600" />
          <p className="mt-3 text-sm text-slate-500">Loading the shop…</p>
        </div>
      </div>
    )
  }

  if (offline) {
    return (
      <div className="mx-auto flex min-h-dvh max-w-md items-center px-4">
        <Card className="w-full">
          <EmptyState
            icon={<AlertIcon className="size-6" />}
            title="We cannot reach the shop right now"
            detail={offline}
            action={<Button onClick={() => void reconnect()}>Try again</Button>}
          />
        </Card>
      </div>
    )
  }

  return <>{children}</>
}

function NotFound() {
  return (
    <div className="mx-auto max-w-lg px-4 py-20">
      <Card>
        <EmptyState
          icon={<SearchIcon className="size-6" />}
          title="That page does not exist"
          detail="The link may be old, or the page may have moved."
          action={
            <Link to="/">
              <Button>Go to the storefront</Button>
            </Link>
          }
        />
      </Card>
    </div>
  )
}
