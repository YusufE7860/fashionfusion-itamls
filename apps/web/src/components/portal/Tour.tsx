/**
 * Interactive page-by-page tour for the Store Portal.
 *
 * Drives the user through each page, highlighting the key UI elements with
 * a spotlight cutout and explainer tooltip. Auto-navigates between pages
 * using react-router. Keyboard shortcuts: Esc to skip, Arrow Right to
 * advance.
 *
 * Elements are targeted by data-tour-id attributes added to Portal.tsx.
 * If a target can't be found (e.g. empty state hides the element), the
 * step falls back to a centered modal explanation.
 *
 * The final step offers "Don't show me this again" — ticked, the tour
 * won't auto-open on future logins; unticked, it opens every login so
 * users who skip get another chance to go through it.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  X, ChevronLeft, ChevronRight, SkipForward, CheckCircle2,
} from 'lucide-react';
import { useTour } from '../../store/tour';

// Each step can either highlight a selector OR present as a centered card.
// The driver navigates to `path` first, then hunts for `selector`.
export interface Step {
  path: string;              // where to navigate before showing
  selector?: string;         // data-tour-id of the element to highlight (optional)
  title: string;
  body: string;
  tip?: string;
  placement?: 'top' | 'bottom' | 'left' | 'right' | 'center';
}

export const TOUR_STEPS: Step[] = [
  {
    path: '/portal',
    title: 'Welcome to your Store Portal 👋',
    body: 'In the next few minutes I\'ll walk you through every page and show you what each one does. Tap Next to begin.',
    placement: 'center',
  },
  {
    path: '/portal',
    selector: 'home-welcome',
    title: 'Your home page',
    body: 'This is where you land every time. A quick greeting and the orange Log a Call button are right here.',
    placement: 'bottom',
  },
  {
    path: '/portal',
    selector: 'home-log-call',
    title: 'Log a call — fastest route',
    body: 'Tap this button any time something breaks. Takes about 30 seconds end to end.',
    tip: 'Available from every page, not just home.',
    placement: 'bottom',
  },
  {
    path: '/portal',
    selector: 'home-kpis',
    title: 'Your current numbers',
    body: 'Open calls, calls in progress, repairs out, stores you cover. Updates automatically.',
    placement: 'bottom',
  },
  {
    path: '/portal',
    selector: 'home-contact',
    title: 'Your IT contact',
    body: 'The person helping you right now, with phone and email ready. On weekends this switches to whoever\'s on call.',
    placement: 'left',
  },
  {
    path: '/portal/calls',
    selector: 'calls-filters',
    title: 'Call list — filter by status',
    body: 'Open shows what\'s still being worked on. In Progress is what IT has picked up. Closed shows what we\'ve resolved.',
    placement: 'bottom',
  },
  {
    path: '/portal/calls',
    selector: 'calls-list',
    title: 'Each call tells its story',
    body: 'Date logged, status pill, priority, and the latest reply from IT — all visible at a glance. Tap a card to open it.',
    placement: 'top',
  },
  {
    path: '/portal/calls/new',
    selector: 'callnew-picker',
    title: 'Picking the right issue',
    body: 'Scroll through categories and pick the one that matches. Icons help you spot the right section quickly.',
    placement: 'top',
  },
  {
    path: '/portal/calls/new',
    selector: 'callnew-description',
    title: 'Describe the problem',
    body: 'Once you pick an issue, we pre-fill questions to answer. The more detail, the faster we can fix it. 🎤 tap the mic to dictate.',
    placement: 'top',
  },
  {
    path: '/portal/repairs',
    selector: 'repairs-banner',
    title: 'Repairs happen automatically',
    body: 'You don\'t log repairs here. Just log a call — if the tech decides it needs to be sent away, they\'ll set the repair up and you\'ll see it track here.',
    placement: 'bottom',
  },
  {
    path: '/portal/assets',
    selector: 'assets-search',
    title: 'Your IT equipment register',
    body: 'Every PC, printer, till, router and TV at your store, grouped by type. Search by name, serial or model.',
    placement: 'bottom',
  },
  {
    path: '/portal',
    title: 'You\'re ready 🎉',
    body: 'That\'s the whole portal in under two minutes. Tap "Log my first call" below or close this tour. Remember: the ? button in the header reopens this tutorial any time.',
    placement: 'center',
  },
];

// ---- component ----------------------------------------------------------

interface TourProps {
  userId: string;
  onFinish: () => void;
}

export function Tour({ userId, onFinish }: TourProps) {
  const tour = useTour();
  const navigate = useNavigate();
  const location = useLocation();
  const step = TOUR_STEPS[tour.stepIndex];
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [dontShow, setDontShow] = useState<boolean>(!!tour.dontShowAgain[userId]);
  const timeoutRef = useRef<number | null>(null);
  const isLastStep = tour.stepIndex === TOUR_STEPS.length - 1;

  // Navigate to the step's page if we're not there yet.
  useEffect(() => {
    if (!step) return;
    if (location.pathname !== step.path) {
      navigate(step.path);
    }
  }, [tour.stepIndex, step?.path, navigate, location.pathname]);

  // Find the target element and measure it. Retry a few times while the
  // new page's DOM is still mounting.
  useLayoutEffect(() => {
    if (!step?.selector) { setRect(null); return; }
    if (timeoutRef.current) window.clearTimeout(timeoutRef.current);

    let attempts = 0;
    const tryFind = () => {
      const el = document.querySelector(`[data-tour-id="${step.selector}"]`);
      if (el) {
        el.scrollIntoView({ block: 'center', behavior: 'smooth' });
        // Give the smooth scroll ~400ms to settle before measuring
        timeoutRef.current = window.setTimeout(() => {
          setRect(el.getBoundingClientRect());
        }, 400);
      } else if (attempts < 10) {
        attempts++;
        timeoutRef.current = window.setTimeout(tryFind, 150);
      } else {
        // Give up — fall back to a centered card.
        setRect(null);
      }
    };
    tryFind();
    return () => { if (timeoutRef.current) window.clearTimeout(timeoutRef.current); };
  }, [tour.stepIndex, step?.selector, location.pathname]);

  // Recompute on viewport changes while this step is live.
  useEffect(() => {
    if (!step?.selector) return;
    const handler = () => {
      const el = document.querySelector(`[data-tour-id="${step.selector}"]`);
      if (el) setRect(el.getBoundingClientRect());
    };
    window.addEventListener('resize', handler);
    window.addEventListener('scroll', handler, true);
    return () => {
      window.removeEventListener('resize', handler);
      window.removeEventListener('scroll', handler, true);
    };
  }, [step?.selector]);

  // Keyboard shortcuts
  useEffect(() => {
    const handler = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { skip(); }
      else if (ev.key === 'ArrowRight') { advance(); }
      else if (ev.key === 'ArrowLeft')  { tour.prev(); }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tour.stepIndex]);

  function skip() {
    tour.setDontShowAgain(userId, dontShow);
    tour.stop();
    onFinish();
  }
  function advance() {
    if (isLastStep) { skip(); return; }
    tour.next();
  }

  if (!step) return null;

  // Decide tooltip position: either anchored to the spotlight rect or centered.
  const centered = !rect || step.placement === 'center';
  const tooltipStyle: React.CSSProperties = centered
    ? { top: '50%', left: '50%', transform: 'translate(-50%, -50%)' }
    : computeTooltipPosition(rect!, (step.placement === 'center' ? 'bottom' : step.placement) ?? 'bottom');

  // Build spotlight cutout path.
  const spotlight = rect
    ? `M0,0 L${window.innerWidth},0 L${window.innerWidth},${window.innerHeight} L0,${window.innerHeight} Z
       M${rect.left - 8},${rect.top - 8}
       L${rect.left - 8},${rect.bottom + 8}
       L${rect.right + 8},${rect.bottom + 8}
       L${rect.right + 8},${rect.top - 8} Z`
    : null;

  return (
    <div className="fixed inset-0 z-[70]">
      {/* SVG spotlight overlay — click outside the target to skip */}
      <svg
        className="pointer-events-auto absolute inset-0 h-full w-full"
        onClick={(e) => { if (e.target === e.currentTarget) skip(); }}
        style={{ cursor: rect ? 'default' : 'pointer' }}
      >
        <defs>
          <filter id="shadow">
            <feGaussianBlur in="SourceAlpha" stdDeviation="4"/>
            <feOffset dx="0" dy="2" result="offsetblur"/>
            <feComponentTransfer><feFuncA type="linear" slope="0.5"/></feComponentTransfer>
            <feMerge>
              <feMergeNode/>
              <feMergeNode in="SourceGraphic"/>
            </feMerge>
          </filter>
        </defs>
        {spotlight ? (
          <path d={spotlight} fill="rgba(2, 6, 23, 0.72)" fillRule="evenodd"/>
        ) : (
          <rect width="100%" height="100%" fill="rgba(2, 6, 23, 0.72)"/>
        )}
        {rect && (
          <rect
            x={rect.left - 8} y={rect.top - 8}
            width={rect.width + 16} height={rect.height + 16}
            rx="10" ry="10"
            fill="none"
            stroke="rgba(255, 193, 7, 0.9)"
            strokeWidth="2"
            strokeDasharray="8 4"
            className="animate-pulse"
          />
        )}
      </svg>

      {/* Tooltip */}
      <div
        className="pointer-events-auto absolute w-[min(360px,calc(100vw-32px))] rounded-xl bg-white p-4 shadow-2xl ring-1 ring-black/5 dark:bg-slate-900 dark:ring-white/10"
        style={tooltipStyle}
      >
        {/* Progress bar */}
        <div className="mb-3 flex items-center justify-between gap-3">
          <div className="flex-1">
            <div className="h-1 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
              <div
                className="h-full rounded-full bg-brand-500 transition-all duration-300"
                style={{ width: `${((tour.stepIndex + 1) / TOUR_STEPS.length) * 100}%` }}
              />
            </div>
            <div className="mt-1 text-[10px] font-medium uppercase tracking-wider text-slate-400">
              Step {tour.stepIndex + 1} of {TOUR_STEPS.length}
            </div>
          </div>
          <button
            onClick={skip}
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-white"
            title="Skip the tour (Esc)"
          >
            <X size={14}/>
          </button>
        </div>

        <h3 className="font-display text-base font-bold text-slate-900 dark:text-white">{step.title}</h3>
        <p className="mt-1.5 text-sm text-slate-600 dark:text-slate-300">{step.body}</p>

        {step.tip && (
          <div className="mt-3 rounded-md bg-amber-50 p-2 text-[11px] text-amber-800 dark:bg-amber-950/40 dark:text-amber-300">
            <span className="font-semibold">Tip: </span>{step.tip}
          </div>
        )}

        {/* Last-step "Don't show again" */}
        {isLastStep && (
          <label className="mt-3 flex cursor-pointer items-center gap-2 text-xs text-slate-600 dark:text-slate-300">
            <input
              type="checkbox"
              checked={dontShow}
              onChange={(e) => setDontShow(e.target.checked)}
              className="h-4 w-4 cursor-pointer accent-brand-500"
            />
            Don't show this tutorial again
          </label>
        )}

        <div className="mt-4 flex items-center justify-between gap-2">
          <button
            onClick={skip}
            className="flex items-center gap-1 rounded-md px-2 py-1.5 text-xs text-slate-500 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white"
          >
            <SkipForward size={12}/>Skip tour
          </button>
          <div className="flex gap-2">
            {tour.stepIndex > 0 && (
              <button
                onClick={tour.prev}
                className="flex items-center gap-1 rounded-md border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
              >
                <ChevronLeft size={12}/>Back
              </button>
            )}
            <button
              onClick={advance}
              className="flex items-center gap-1 rounded-md bg-brand-500 px-4 py-1.5 text-xs font-semibold text-white shadow hover:bg-brand-400"
            >
              {isLastStep ? (<><CheckCircle2 size={12}/>Done</>) : (<>Next<ChevronRight size={12}/></>)}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

// Place the tooltip beside the highlighted rect, clamped inside the viewport.
function computeTooltipPosition(rect: DOMRect, placement: 'top'|'bottom'|'left'|'right'): React.CSSProperties {
  const margin = 16;
  const tooltipW = 360;
  const tooltipH = 230;  // estimate; CSS can flex a bit

  let top = 0, left = 0;
  switch (placement) {
    case 'top':
      top  = rect.top - tooltipH - margin;
      left = rect.left + rect.width / 2 - tooltipW / 2;
      break;
    case 'bottom':
      top  = rect.bottom + margin;
      left = rect.left + rect.width / 2 - tooltipW / 2;
      break;
    case 'left':
      top  = rect.top + rect.height / 2 - tooltipH / 2;
      left = rect.left - tooltipW - margin;
      break;
    case 'right':
      top  = rect.top + rect.height / 2 - tooltipH / 2;
      left = rect.right + margin;
      break;
  }
  // Clamp inside the viewport
  top  = Math.max(margin, Math.min(window.innerHeight - tooltipH - margin, top));
  left = Math.max(margin, Math.min(window.innerWidth  - tooltipW  - margin, left));
  return { top, left };
}
