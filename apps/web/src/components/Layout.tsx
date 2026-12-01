import { useEffect, useMemo, useState } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  LayoutDashboard, Boxes, Store, Truck, ShieldCheck, LogOut, Wrench,
  FileBarChart, Bell, Printer, ChevronDown, Package, MonitorSmartphone, Building2, LifeBuoy,
  ClipboardList, Monitor, Film, Terminal, Eye, EyeOff, Pencil, RotateCcw, GripVertical,
  Menu, X, Plus, Home,
} from 'lucide-react';
import clsx from 'clsx';
import { useAuth } from '@/store/auth';
import { api } from '@/api/client';
import { FusionMark } from './FusionMark';
import { ForceChangePasswordModal } from './ForceChangePasswordModal';
import { InactivityGuard } from './InactivityGuard';
import { InstallPrompt } from './InstallPrompt';
import { Download } from 'lucide-react';
import { useInstall } from '@/hooks/useInstall';

type SingleItem  = { kind: 'single'; id: string; label: string; icon: any; to: string; end?: boolean };
type GroupItem   = { kind: 'group';  id: string; label: string; icon: any; items: { to: string; label: string; end?: boolean }[] };
type NavEntry    = SingleItem | GroupItem;

const NAV: NavEntry[] = [
  { kind: 'single', id: 'dashboard', label: 'Dashboard', icon: LayoutDashboard, to: '/', end: true },
  { kind: 'single', id: 'alerts',    label: 'Alerts',    icon: Bell,            to: '/alerts' },
  { kind: 'single', id: 'reminders', label: 'Reminders & Tasks', icon: ClipboardList, to: '/reminders' },
  { kind: 'group', id: 'hq', label: 'Head Office', icon: Building2, items: [
    { to: '/hq',             label: 'HQ Assets' },
    { to: '/hq/departments', label: 'HQ Departments' },
    { to: '/hq/agents',      label: 'HQ Agent Enrollment' },
  ] },

  { kind: 'group', id: 'inventory', label: 'Inventory', icon: Boxes, items: [
    { to: '/assets',    label: 'Assets' },
    { to: '/stock',     label: 'Stock' },
    { to: '/software',  label: 'Software' },
    { to: '/incidents', label: 'Equipment incidents' },
  ] },

  { kind: 'group', id: 'logistics', label: 'Logistics', icon: Truck, items: [
    { to: '/grv',         label: 'GRV' },
    { to: '/ibt',         label: 'IBT' },
    { to: '/procurement',     label: 'Procurement' },
    { to: '/procurement/pos', label: 'Purchase Orders' },
    { to: '/invoices',        label: 'Invoices' },
  ] },

  { kind: 'group', id: 'service', label: 'Service', icon: Wrench, items: [
    { to: '/repairs',    label: 'Repairs' },
    { to: '/warranties', label: 'Warranties' },
  ] },

  { kind: 'group', id: 'helpdesk', label: 'Helpdesk', icon: LifeBuoy, items: [
    { to: '/helpdesk',                label: 'Queue' },
    { to: '/helpdesk/new',            label: 'Log a call' },
    { to: '/helpdesk/kb',             label: 'Knowledge base' },
    { to: '/helpdesk/reports',        label: 'Reports' },
    { to: '/helpdesk/analytics',      label: 'Analytics' },
    { to: '/helpdesk/tech-kpis',      label: 'Technician KPIs' },
    { to: '/helpdesk/exports',        label: 'Report templates' },
    { to: '/helpdesk/audit',          label: 'Audit log' },
    { to: '/helpdesk/import',         label: 'Import legacy tickets' },
    { to: '/helpdesk/business-hours', label: 'Business hours' },
    { to: '/helpdesk/oncall',         label: 'On-call rota' },
    { to: '/helpdesk/admin',          label: 'Configuration' },
  ] },

  { kind: 'group', id: 'toner', label: 'Toner', icon: Printer, items: [
    { to: '/toner',        label: 'Dashboard', end: true },
    { to: '/toner/plan',   label: 'Annual Plan' },
    { to: '/toner/orders', label: 'Orders' },
    { to: '/toner/types',  label: 'Toner Types' },
  ] },

  { kind: 'group', id: 'stores', label: 'Stores', icon: Store, items: [
    { to: '/stores',         label: 'Stores' },
    { to: '/regions',        label: 'Regions' },
    { to: '/area-managers',  label: 'Area Managers' },
    { to: '/audits',         label: 'Audits' },
    { to: '/stores/wizard',  label: 'New Store Wizard' },
    { to: '/mikrotik',       label: 'MikroTik Configs' },
    { to: '/stores/agents',  label: 'PC Agent Enrollment' },
    { to: '/stores/pinpads', label: 'PIN Pads (Nedbank)' },
    { to: '/stores/dvrs',    label: 'CCTV / DVRs' },
  ] },

  { kind: 'group', id: 'rmm', label: 'RMM', icon: Terminal, items: [
    { to: '/rmm',            label: 'Remote PCs' },
  ] },

  { kind: 'group', id: 'signage', label: 'Signage', icon: Film, items: [
    { to: '/signage/devices',   label: 'Media Players' },
    { to: '/signage/videos',    label: 'Videos' },
    { to: '/signage/playlists', label: 'Playlists' },
    { to: '/signage/install',   label: 'Install New Device' },
  ] },

  { kind: 'single', id: 'reports', label: 'Reports', icon: FileBarChart, to: '/reports' },

  { kind: 'group', id: 'admin', label: 'Admin', icon: ShieldCheck, items: [
    { to: '/admin/users',       label: 'Users & Access' },
    { to: '/admin/departments', label: 'HQ Departments' },
    { to: '/admin/templates',   label: 'Store Templates' },
    { to: '/admin/skus',      label: 'SKUs & Pricing' },
    { to: '/admin/activity',  label: 'Activity Log' },
    { to: '/admin/updates',   label: 'Updates' },
    { to: '/admin/security',  label: 'My Security' },
    { to: '/admin/api-keys',  label: 'API Keys' },
  ] },
];

function useUpdateBadge() {
  const q = useQuery({
    queryKey: ['update-status'],
    queryFn: () => api.get('/admin/updates/status').then((r) => r.data).catch(() => null),
    refetchInterval: 5 * 60_000,
    staleTime: 60_000,
    retry: false,
  });
  return !!q.data?.available;
}

type Pref = { itemId: string; position: number; isHidden: boolean };

export function Layout() {
  const user = useAuth((s) => s.user);
  const logout = useAuth((s) => s.logout);
  const location = useLocation();
  const qc = useQueryClient();
  const updateAvailable = useUpdateBadge();
  const [open, setOpen] = useState<string | null>(null);
  const [editMode, setEditMode] = useState(false);
  // Mobile drawer open state. Starts closed. On route change we auto-close so
  // tapping a nav link doesn't leave the drawer covering the content.
  const [drawerOpen, setDrawerOpen] = useState(false);
  useEffect(() => { setDrawerOpen(false); }, [location.pathname]);

  // Manual install trigger — surfaced in the user card below for anyone who
  // dismissed the banner but later wants the installed app.
  const install = useInstall();

  // Load per-user sidebar preferences (order + hide/show).
  const prefs = useQuery({
    queryKey: ['nav-prefs'],
    queryFn: () => api.get('/me/nav-preferences').then((r) => r.data as Pref[]).catch(() => [] as Pref[]),
    staleTime: 60_000,
  });

  // Compute the ordered + filtered NAV. Items without a preference row keep
  // their default order at the end.
  const orderedNav = useMemo(() => {
    const byId = new Map<string, Pref>((prefs.data ?? []).map((p) => [p.itemId, p]));
    const positioned = NAV.map((n, defaultIdx) => {
      const p = byId.get(n.id);
      return {
        entry: n,
        position: p ? p.position : NAV.length + defaultIdx,
        isHidden: p?.isHidden ?? false,
      };
    });
    positioned.sort((a, b) => a.position - b.position);
    return positioned;
  }, [prefs.data]);

  const savePrefs = useMutation({
    mutationFn: (items: Pref[]) => api.post('/me/nav-preferences', { items }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['nav-prefs'] }),
  });
  const resetPrefs = useMutation({
    mutationFn: () => api.post('/me/nav-preferences/reset').then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['nav-prefs'] }),
  });

  // Local working copy during edit mode — committed on drop
  const [workingOrder, setWorkingOrder] = useState<Pref[] | null>(null);
  const effectiveOrder = useMemo(() => workingOrder ?? orderedNav.map((o, i) => ({
    itemId: o.entry.id, position: i, isHidden: o.isHidden,
  })), [workingOrder, orderedNav]);

  function updatePref(itemId: string, patch: Partial<Pref>) {
    const current = effectiveOrder.map((c) => c.itemId === itemId ? { ...c, ...patch } : c);
    setWorkingOrder(current);
    savePrefs.mutate(current);
  }

  // Drag-and-drop reordering
  const [dragId, setDragId] = useState<string | null>(null);
  const [dragOverId, setDragOverId] = useState<string | null>(null);
  function onDragStart(e: React.DragEvent, itemId: string) {
    setDragId(itemId);
    e.dataTransfer.effectAllowed = 'move';
    // Needed for Firefox
    e.dataTransfer.setData('text/plain', itemId);
  }
  function onDragOver(e: React.DragEvent, overId: string) {
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    if (dragOverId !== overId) setDragOverId(overId);
  }
  function onDragEnd() { setDragId(null); setDragOverId(null); }
  function onDrop(e: React.DragEvent, targetId: string) {
    e.preventDefault();
    const srcId = dragId ?? e.dataTransfer.getData('text/plain');
    if (!srcId || srcId === targetId) { onDragEnd(); return; }
    const current = [...effectiveOrder];
    const srcIdx = current.findIndex((c) => c.itemId === srcId);
    const tgtIdx = current.findIndex((c) => c.itemId === targetId);
    if (srcIdx < 0 || tgtIdx < 0) { onDragEnd(); return; }
    const [moved] = current.splice(srcIdx, 1);
    current.splice(tgtIdx, 0, moved);
    const renumbered = current.map((c, i) => ({ ...c, position: i }));
    setWorkingOrder(renumbered);
    savePrefs.mutate(renumbered);
    onDragEnd();
  }

  useEffect(() => {
    const match = NAV.find((n) => n.kind === 'group' && n.items.some((i) =>
      i.end ? location.pathname === i.to : location.pathname.startsWith(i.to),
    ));
    if (match) setOpen(match.id);
  }, [location.pathname]);

  return (
    <div className="relative flex h-full flex-col bg-white md:grid md:grid-cols-[280px_1fr]">
      <ForceChangePasswordModal />
      <InactivityGuard />
      <InstallPrompt />

      {/* ---------- Mobile top bar ---------- */}
      <header className="sticky top-0 z-30 flex items-center justify-between border-b border-ink-500/20 bg-white px-3 py-2 shadow-sm md:hidden"
        style={{ paddingTop: 'calc(env(safe-area-inset-top, 0px) + 0.5rem)' }}>
        <button onClick={() => setDrawerOpen(true)}
          className="rounded-lg p-2 text-ink-100 hover:bg-slate-100 active:scale-95"
          aria-label="Open menu">
          <Menu size={22} />
        </button>
        <FusionMark size="sm" />
        <NavLink to="/helpdesk/new"
          className="rounded-lg p-2 text-brand-600 hover:bg-brand-50 active:scale-95"
          aria-label="New ticket">
          <Plus size={22}/>
        </NavLink>
      </header>

      {/* ---------- Mobile backdrop ---------- */}
      {drawerOpen && (
        <div className="fixed inset-0 z-40 bg-black/50 md:hidden" onClick={() => setDrawerOpen(false)} />
      )}

      {/* ---------- Sidebar (drawer on mobile, static column on desktop) ----------
          IMPORTANT: do NOT add `relative` to the base class — Tailwind defines
          `.relative` AFTER `.fixed` in its stylesheet so `relative` would win
          and the sidebar would stay in the flex-column flow on mobile, pushing
          the main content down by its full height. Mobile is purely `fixed`;
          desktop uses the media query `md:static` which wins on >= 768px. */}
      <aside className={clsx(
        'z-50 flex max-h-screen w-[280px] shrink-0 flex-col border-r border-ink-500 bg-sidebar-gradient',
        'fixed inset-y-0 left-0 transition-transform duration-200',
        drawerOpen ? 'translate-x-0' : '-translate-x-full',
        'md:static md:translate-x-0',
      )}
      style={{ paddingTop: 'env(safe-area-inset-top, 0px)' }}>
        {/* Brand */}
        <div className="relative flex flex-col items-center px-4 py-6">
          <div className="rounded-lg bg-[#0b0f1a] px-6 py-4">
            <FusionMark size="md" />
          </div>
          <div className="mt-3 text-[10px] font-bold uppercase tracking-[0.22em] text-ink-400">
            IT Command Center
          </div>
        </div>

        <div className="mx-3 h-px bg-ink-500" />

        {/* Nav — ordered by user preference, filtered by hide/show (unless editing) */}
        <nav className="flex-1 overflow-y-auto p-3">
          {orderedNav
            .filter((o) => editMode || !o.isHidden)
            .map((o) => {
              const entry = o.entry;
              const inner = entry.kind === 'single'
                ? <SingleNav entry={entry} updateBadge={entry.id === 'admin' && updateAvailable} />
                : <GroupNav  entry={entry}
                             isOpen={open === entry.id}
                             onToggle={() => setOpen(open === entry.id ? null : entry.id)}
                             updateBadge={entry.id === 'admin' && updateAvailable} />;

              if (!editMode) return <div key={entry.id}>{inner}</div>;

              const isDragging = dragId === entry.id;
              const isDropTarget = dragOverId === entry.id && dragId !== entry.id;

              return (
                <div key={entry.id}
                  draggable
                  onDragStart={(e) => onDragStart(e, entry.id)}
                  onDragOver={(e) => onDragOver(e, entry.id)}
                  onDragEnd={onDragEnd}
                  onDrop={(e) => onDrop(e, entry.id)}
                  className={clsx(
                    'group relative mb-1 rounded-lg transition-all',
                    isDragging && 'opacity-40',
                    isDropTarget && 'ring-2 ring-brand-500',
                    o.isHidden && 'border border-dashed border-ink-500/40 opacity-60',
                  )}>
                  {/* Drag handle on the left */}
                  <div className="pointer-events-none absolute -left-1 top-1/2 -translate-y-1/2 cursor-grab opacity-60 group-hover:opacity-100">
                    <GripVertical size={14} className="text-ink-300" />
                  </div>
                  {/* Hide/show toggle on the right */}
                  <button type="button"
                    className="pointer-events-auto absolute right-1 top-1/2 z-10 -translate-y-1/2 rounded bg-white/90 p-1 opacity-70 ring-1 ring-ink-500/30 hover:bg-brand-50 group-hover:opacity-100"
                    title={o.isHidden ? 'Show' : 'Hide'}
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); updatePref(entry.id, { isHidden: !o.isHidden }); }}>
                    {o.isHidden ? <EyeOff size={12}/> : <Eye size={12}/>}
                  </button>
                  <div className="pl-3 pr-7 pointer-events-none">
                    <div className="pointer-events-auto">{inner}</div>
                  </div>
                </div>
              );
            })}
        </nav>

        {/* Sidebar editor controls */}
        <div className="mx-3 mb-2 flex items-center justify-between gap-1 text-[10px] text-ink-300">
          <button
            type="button"
            className={clsx(
              'flex items-center gap-1 rounded px-2 py-1 transition-colors',
              editMode ? 'bg-brand-500/10 text-brand-700 ring-1 ring-brand-400' : 'hover:bg-ink-500/5',
            )}
            onClick={() => setEditMode((v) => !v)}>
            <Pencil size={10}/>{editMode ? 'Done' : 'Customise'}
          </button>
          {editMode && (
            <button type="button" className="flex items-center gap-1 rounded px-2 py-1 hover:bg-ink-500/5"
              onClick={() => { if (confirm('Reset sidebar to default?')) resetPrefs.mutate(); }}>
              <RotateCcw size={10}/>Reset
            </button>
          )}
        </div>

        {/* User card */}
        <div className="m-3 mt-0 rounded-xl border border-ink-500 bg-white p-3">
          {user && (
            <div className="mb-2 flex items-center gap-2.5">
              <div className="grid h-9 w-9 place-items-center rounded-full bg-brand-500 text-xs font-bold text-white">
                {user.fullName.split(' ').map((p: string) => p[0]).slice(0,2).join('')}
              </div>
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold text-ink-50">{user.fullName}</div>
                <div className="truncate text-[11px] uppercase tracking-wider text-brand-600">{user.role.replaceAll('_',' ')}</div>
              </div>
            </div>
          )}
          {install.canInstall && (
            <button
              onClick={() => install.promptInstall()}
              className="mb-1.5 flex w-full items-center justify-center gap-2 rounded-md border border-brand-500 bg-brand-50 px-3 py-1.5 text-xs font-medium text-brand-700 hover:bg-brand-100 transition-colors"
              title="Add ITAMLS to your home screen (mobile) or Start menu / Dock (desktop)">
              <Download size={13}/> Install app
            </button>
          )}
          <button onClick={logout} className="flex w-full items-center justify-center gap-2 rounded-md border border-ink-500 bg-white px-3 py-1.5 text-xs font-medium text-ink-200 hover:border-rose-300 hover:bg-rose-50 hover:text-rose-700 transition-colors">
            <LogOut size={13}/> Sign out
          </button>
        </div>
      </aside>

      {/* ---------- Main ---------- */}
      <main className="relative flex-1 overflow-y-auto bg-white pb-16 md:pb-0">
        {updateAvailable && (
          <div className="border-b border-brand-200 bg-brand-50 px-4 py-2 text-xs text-brand-700 md:px-8">
            <NavLink to="/admin/updates" className="inline-flex items-center gap-2 hover:underline">
              <Package size={12}/> A new version is available — click here to review and install
            </NavLink>
          </div>
        )}
        <div className="mx-auto max-w-7xl px-3 py-4 sm:px-4 md:px-8 md:py-8">
          <Outlet />
        </div>
      </main>

      {/* ---------- Mobile bottom tab bar ---------- */}
      <nav className="fixed inset-x-0 bottom-0 z-30 flex items-stretch justify-around border-t border-ink-500/20 bg-white/95 backdrop-blur md:hidden"
        style={{ paddingBottom: 'env(safe-area-inset-bottom, 0px)' }}>
        <BottomTab to="/" icon={<Home size={20}/>} label="Home" end />
        <BottomTab to="/helpdesk" icon={<LifeBuoy size={20}/>} label="Tickets" />
        <BottomTab to="/helpdesk/new" icon={<Plus size={24}/>} label="Log" primary />
        <BottomTab to="/signage/devices" icon={<Film size={20}/>} label="Signage" />
        <BottomTab to="/alerts" icon={<Bell size={20}/>} label="Alerts" />
      </nav>
    </div>
  );
}

function BottomTab({ to, icon, label, end, primary }:
  { to: string; icon: any; label: string; end?: boolean; primary?: boolean }) {
  return (
    <NavLink to={to} end={end}
      className={({ isActive }) => clsx(
        'flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[10px] font-medium active:scale-95',
        primary
          ? 'text-white'
          : isActive ? 'text-brand-700' : 'text-ink-300',
      )}>
      {primary ? (
        <span className="-mt-5 grid h-11 w-11 place-items-center rounded-full bg-brand-500 shadow-lg">{icon}</span>
      ) : icon}
      <span className={primary ? 'text-ink-200' : ''}>{label}</span>
    </NavLink>
  );
}

function SingleNav({ entry, updateBadge }: { entry: SingleItem; updateBadge?: boolean }) {
  const Icon = entry.icon;
  return (
    <NavLink to={entry.to} end={entry.end}
      className={({ isActive }) => clsx(
        'group relative mb-1 flex items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-all',
        isActive
          ? 'bg-brand-50 text-brand-700 font-medium'
          : 'text-ink-200 hover:bg-ink-600 hover:text-ink-50',
      )}>
      {({ isActive }) => (
        <>
          {isActive && <span className="absolute left-0 top-1.5 h-6 w-0.5 rounded-r-full bg-brand-500" />}
          <Icon size={16} className={isActive ? 'text-brand-600' : 'text-ink-300 group-hover:text-ink-100'} />
          <span className="flex-1">{entry.label}</span>
          {updateBadge && <UpdateDot />}
        </>
      )}
    </NavLink>
  );
}

function GroupNav({ entry, isOpen, onToggle, updateBadge }:
  { entry: GroupItem; isOpen: boolean; onToggle: () => void; updateBadge?: boolean }) {
  const Icon = entry.icon;
  return (
    <div className="mb-1">
      <button
        onClick={onToggle}
        className={clsx(
          'group flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-sm transition-all',
          isOpen
            ? 'bg-brand-50 text-brand-700 font-medium'
            : 'text-ink-200 hover:bg-ink-600 hover:text-ink-50',
        )}
      >
        <Icon size={16} className={isOpen ? 'text-brand-600' : 'text-ink-300 group-hover:text-ink-100'} />
        <span className="flex-1 text-left">{entry.label}</span>
        {updateBadge && !isOpen && <UpdateDot />}
        <ChevronDown size={14}
          className={clsx('transition-transform', isOpen ? 'rotate-180' : '',
                          isOpen ? 'text-brand-600' : 'text-ink-400')} />
      </button>

      <div
        className={clsx(
          'grid overflow-hidden transition-[grid-template-rows] duration-200 ease-out',
          isOpen ? 'grid-rows-[1fr]' : 'grid-rows-[0fr]',
        )}
      >
        <div className="min-h-0">
          <div className="mt-1 space-y-0.5 py-1 pl-3 pr-1">
            {entry.items.map((item) => (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) => clsx(
                  'relative flex items-center gap-2 rounded-md px-3 py-1.5 text-[13px] transition-colors',
                  isActive
                    ? 'bg-white font-medium text-ink-50 shadow-card'
                    : 'text-ink-200 hover:bg-white hover:text-ink-50',
                )}
              >
                {({ isActive }) => (
                  <>
                    <span className={clsx(
                      'ml-1 inline-block h-1 w-1 rounded-full transition-colors',
                      isActive ? 'bg-brand-500' : 'bg-ink-400',
                    )} />
                    <span className="flex-1">{item.label}</span>
                    {item.to === '/admin/updates' && updateBadge && <UpdateDot />}
                  </>
                )}
              </NavLink>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

function UpdateDot() {
  return (
    <span className="relative inline-flex h-2 w-2 items-center justify-center">
      <span className="absolute h-2 w-2 animate-ping rounded-full bg-brand-400 opacity-75" />
      <span className="relative h-2 w-2 rounded-full bg-brand-500" />
    </span>
  );
}
