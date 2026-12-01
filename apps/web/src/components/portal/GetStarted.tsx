/**
 * Get Started walkthrough for the Store Portal.
 *
 * Shown automatically on first login (tracked in localStorage), and can be
 * re-opened any time from the "?" button in the portal header. Role-aware:
 * store managers see "your store's calls"; area managers see "all your
 * stores".
 *
 * Deliberately simple - no overlay highlights, no dependencies. Just a
 * carousel of friendly cards with a one-line explanation + a visual cue.
 */
import { useState } from 'react';
import { Link } from 'react-router-dom';
import {
  Sparkles, MessageSquare, Plus, Wrench, Package, Bell, Phone,
  ChevronLeft, ChevronRight, X, CheckCircle2,
} from 'lucide-react';

interface Props {
  role: 'STORE_MANAGER' | 'AREA_MANAGER';
  onClose: () => void;
}

export function GetStarted({ role, onClose }: Props) {
  const [step, setStep] = useState(0);
  const isArea = role === 'AREA_MANAGER';

  const steps = [
    {
      icon: <Sparkles size={28} className="text-brand-500"/>,
      title: isArea ? 'Welcome, Area Manager 👋' : 'Welcome to the Store Portal 👋',
      body: isArea
        ? "You can see every call, every repair and every piece of IT equipment across all the stores you look after - in one place."
        : "This is where you log IT problems and track them to fix. No more phone calls that get forgotten.",
    },
    {
      icon: <Plus size={28} className="text-amber-500"/>,
      title: 'Log a call in 30 seconds',
      body: "Tap the orange 'Log a Call' button on the home page. Pick the issue that fits best, fill in the details, hit send. We'll take it from there.",
      tip: "Before you log it, we show you quick fixes to try first - might save you the wait.",
    },
    {
      icon: <MessageSquare size={28} className="text-sky-500"/>,
      title: 'Chat with IT right here',
      body: "Once a call is logged, you can reply to IT directly on the call page. Attach a photo of the error screen - it's often faster than typing.",
      tip: "Tap the 🎤 button on the reply box to dictate with your voice.",
    },
    {
      icon: <Bell size={28} className="text-rose-500"/>,
      title: 'Get a ping when IT replies',
      body: "The portal sends you a notification on your phone when IT updates your call. No need to keep checking.",
      tip: "Make sure to allow notifications when the browser asks - that's how it works.",
    },
    {
      icon: <Phone size={28} className="text-emerald-500"/>,
      title: 'Your IT contact is always on the home',
      body: "The right side of the home page shows who's helping you right now, with their phone and email. On weekends, it switches to whoever's on-call.",
    },
    {
      icon: <Wrench size={28} className="text-violet-500"/>,
      title: 'Repairs happen automatically',
      body: "You don't need to log repairs yourself - just log a call. If the tech decides the item needs to go away for repair, they'll set it up. You'll see progress on the Repairs page.",
    },
    {
      icon: <Package size={28} className="text-cyan-500"/>,
      title: isArea ? 'See all your stores\' equipment' : 'See your IT equipment',
      body: isArea
        ? "The Assets page lists every PC, printer, till, router and TV across your stores - plus their serial numbers and warranty status."
        : "The Assets page lists every PC, printer, till, router and TV at your store. If something goes missing, it's easy to spot.",
    },
    {
      icon: <CheckCircle2 size={28} className="text-emerald-600"/>,
      title: "You're ready",
      body: "Tap the orange 'Log a Call' button whenever something breaks. We'll take it from here.",
    },
  ];

  const s = steps[step];
  const atEnd = step === steps.length - 1;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4" onClick={onClose}>
      <div className="relative w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl dark:bg-slate-900" onClick={(e) => e.stopPropagation()}>
        <button
          onClick={onClose}
          className="absolute right-3 top-3 z-10 flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
          aria-label="Close"
        >
          <X size={18}/>
        </button>

        {/* Progress bar */}
        <div className="h-1 w-full bg-slate-100 dark:bg-slate-800">
          <div
            className="h-full bg-brand-500 transition-all duration-300"
            style={{ width: `${((step + 1) / steps.length) * 100}%` }}
          />
        </div>

        {/* Content */}
        <div className="p-6 pb-4 text-center">
          <div className="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-slate-50 dark:bg-slate-800">
            {s.icon}
          </div>
          <h2 className="mt-4 font-display text-xl font-bold text-slate-900 dark:text-white">
            {s.title}
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-300">
            {s.body}
          </p>
          {s.tip && (
            <div className="mx-auto mt-4 max-w-xs rounded-lg bg-amber-50 p-2.5 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
              <span className="font-semibold">Tip: </span>{s.tip}
            </div>
          )}
        </div>

        {/* Footer controls */}
        <div className="flex items-center justify-between border-t border-slate-100 bg-slate-50/70 px-6 py-3 dark:border-slate-800 dark:bg-slate-900/60">
          <div className="flex gap-1">
            {steps.map((_, i) => (
              <span
                key={i}
                className={`h-1.5 rounded-full transition-all ${
                  i === step
                    ? 'w-6 bg-brand-500'
                    : i < step
                      ? 'w-1.5 bg-brand-300'
                      : 'w-1.5 bg-slate-200 dark:bg-slate-700'
                }`}
              />
            ))}
          </div>
          <div className="flex gap-2">
            {step > 0 && (
              <button
                onClick={() => setStep(step - 1)}
                className="flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-white dark:text-slate-300 dark:hover:bg-slate-800"
              >
                <ChevronLeft size={12}/>Back
              </button>
            )}
            {atEnd ? (
              <Link
                to="/portal/calls/new"
                onClick={onClose}
                className="flex items-center gap-1 rounded-md bg-brand-500 px-4 py-1.5 text-xs font-semibold text-white hover:bg-brand-400"
              >
                Log my first call <ChevronRight size={12}/>
              </Link>
            ) : (
              <button
                onClick={() => setStep(step + 1)}
                className="flex items-center gap-1 rounded-md bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white hover:bg-slate-700 dark:bg-brand-500 dark:hover:bg-brand-400"
              >
                Next<ChevronRight size={12}/>
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

/** localStorage key prefix. We suffix per-user so a brand-new user on a shared
 *  device still sees the walkthrough even if a previous user ran it before. */
const SEEN_KEY_PREFIX = 'itamls-portal-getstarted-seen:';

/** Call at mount to decide whether to auto-open Get Started for THIS user. */
export function shouldAutoShow(userId: string): boolean {
  try {
    return !localStorage.getItem(SEEN_KEY_PREFIX + userId);
  } catch {
    return false;
  }
}

/** Mark Get Started as seen for a specific user so it doesn't auto-open again. */
export function markSeen(userId: string) {
  try { localStorage.setItem(SEEN_KEY_PREFIX + userId, new Date().toISOString()); } catch { /* ignore */ }
}
