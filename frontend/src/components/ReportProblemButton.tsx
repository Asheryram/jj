import { Link, useLocation } from 'react-router-dom'
import { SupportIcon } from './icons'
import { cn } from './ui'

/**
 * A small floating "report a problem" button, on every page a buyer or an agent
 * can be on.
 *
 * Why it floats: the report form existed, but only as a link in the footer and
 * the phone menu, so the person with a problem had to hunt for it. Somebody who
 * has just paid and received nothing is looking at the page they are on, not
 * the bottom of it. It is the same button for a guest buyer and an agent
 * because the form is: it asks what the problem is about, and an agent has
 * their own kind in that list.
 *
 * Deliberately small: a 44px circle with a headset, which people read as "support" (not a "?",
 * which the agent header already uses for the guided tour, and not an alert
 * mark, which reads as a warning), which is the least
 * a thumb can reliably hit. The words slide out on hover or keyboard focus
 * (they are always there for a screen reader). Wider than that and it starts
 * covering what people came to do.
 *
 * `aboveNav` lifts it clear of the signed-in app's phone bottom navigation,
 * which is fixed to the bottom of the screen; on a laptop there is no such bar.
 *
 * Hidden where it would get in the way rather than help:
 *  - the report form itself, which it would only point at;
 *  - checkout, where a floating button sits over the Pay button's corner on a
 *    phone, and somebody mid-payment should not be pulled away from it;
 *  - the assistant chat, whose send button lives in the same corner.
 */
const HIDDEN_ON = [
  /^\/(s\/[^/]+\/)?support$/,
  /^\/(s\/[^/]+\/)?buy\//,
  /^\/(app|admin)\/assistant$/,
]

export function ReportProblemButton({ to, aboveNav = false }: { to: string; aboveNav?: boolean }) {
  const { pathname } = useLocation()
  if (HIDDEN_ON.some((pattern) => pattern.test(pathname))) return null

  return (
    <Link
      to={to}
      aria-label="Report a problem"
      title="Report a problem"
      className={cn(
        'group fixed right-3 z-30 flex h-11 items-center rounded-full border px-3 shadow-md backdrop-blur print:hidden',
        'border-slate-200 bg-white/95 text-slate-600 hover:text-brand-700',
        'dark:border-slate-700 dark:bg-slate-900/95 dark:text-slate-300 dark:hover:text-brand-300',
        'focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-600',
        aboveNav
          ? 'bottom-[calc(env(safe-area-inset-bottom,0px)_+_4.75rem)] lg:bottom-5 lg:right-5'
          : 'bottom-[calc(env(safe-area-inset-bottom,0px)_+_1rem)] sm:bottom-5 sm:right-5',
      )}
    >
      <SupportIcon className="size-5.5 shrink-0" />
      <span
        className={cn(
          'max-w-0 overflow-hidden whitespace-nowrap text-sm font-semibold opacity-0 transition-all duration-200',
          'group-hover:ml-2 group-hover:max-w-[9rem] group-hover:opacity-100',
          'group-focus-visible:ml-2 group-focus-visible:max-w-[9rem] group-focus-visible:opacity-100',
        )}
      >
        Report a problem
      </span>
    </Link>
  )
}
