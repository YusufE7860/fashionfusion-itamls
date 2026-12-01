/**
 * Technician KPI dashboard.
 *
 * Shows one row per active IT user with the headline metrics an IT manager
 * cares about: volume, SLA, speed, quality, and current presence. Period
 * selector at the top (7/30/90 days). Clicking a row opens a detail panel
 * with the raw numbers behind each KPI.
 *
 * Backed by GET /api/v1/helpdesk/metrics/technicians?period=<7d|30d|90d>
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import {
  Activity, Clock, CheckCircle2, AlertCircle, Users, ChevronRight,
  Trophy, TrendingUp, Timer, Target,
} from 'lucide-react';
import { api } from '@/api/client';
import { PageHeader } from '@/components/PageHeader';

type TechKpi = {
  id: string; fullName: string; email: string; role: string;
  presence: 'AVAILABLE'|'BUSY'|'LUNCH'|'AWAY';
  volume: { assigned: number; resolved: number; openNow: number };
  sla: { breaches: number; compliancePct: number | null };
  speed: { avgFirstResponseMinutes: number | null; avgActiveResolveHours: number | null };
  quality: { fcrPct: number | null; csatAvg: number | null; reopenPct: number | null };
  labourHours: number;
};

export function HelpdeskTechKpis() {
  const [period, setPeriod] = useState<'7d' | '30d' | '90d'>('30d');
  const [picked, setPicked] = useState<TechKpi | null>(null);

  const q = useQuery<TechKpi[]>({
    queryKey: ['helpdesk','tech-kpis',period],
    queryFn: () => api.get(`/helpdesk/metrics/technicians?period=${period}`).then(r => r.data),
    refetchInterval: 60_000,   // live-ish
  });

  const rows = q.data ?? [];

  // Team-wide aggregate strip — makes big-screen monitoring useful.
  const total = rows.reduce((a, r) => ({
    assigned: a.assigned + r.volume.assigned,
    resolved: a.resolved + r.volume.resolved,
    openNow:  a.openNow  + r.volume.openNow,
    breaches: a.breaches + r.sla.breaches,
  }), { assigned: 0, resolved: 0, openNow: 0, breaches: 0 });
  const teamSla = total.assigned > 0 ? Math.round((1 - total.breaches / total.assigned) * 100) : null;

  return (
    <>
      <PageHeader
        title="Technician KPIs"
        subtitle="How each tech is performing over the selected period"
        actions={
          <div className="flex gap-1 rounded-md bg-slate-100 p-1 text-xs">
            {(['7d','30d','90d'] as const).map(p => (
              <button key={p} onClick={() => setPeriod(p)}
                className={`rounded px-3 py-1.5 ${period === p ? 'bg-white font-medium text-ink-50 shadow-sm' : 'text-ink-300'}`}
              >
                {p === '7d' ? 'Last 7 days' : p === '30d' ? 'Last 30 days' : 'Last 90 days'}
              </button>
            ))}
          </div>
        }
      />

      {/* Team KPIs */}
      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-5">
        <TeamKpi icon={<Users size={16}/>}         label="Techs"       value={rows.length}        tone="slate" />
        <TeamKpi icon={<Activity size={16}/>}      label="Assigned"    value={total.assigned}     tone="sky" />
        <TeamKpi icon={<CheckCircle2 size={16}/>}  label="Resolved"    value={total.resolved}     tone="emerald" />
        <TeamKpi icon={<AlertCircle size={16}/>}   label="SLA breach"  value={total.breaches}     tone="rose" />
        <TeamKpi icon={<Target size={16}/>}        label="SLA %"       value={teamSla != null ? `${teamSla}%` : '—'} tone="amber" />
      </div>

      {/* KPI table */}
      <div className="card overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-ink-300">
              <tr>
                <th className="px-3 py-2 text-left">Technician</th>
                <th className="px-3 py-2 text-right" title="Tickets assigned in the period">Assigned</th>
                <th className="px-3 py-2 text-right" title="Tickets resolved in the period">Resolved</th>
                <th className="px-3 py-2 text-right" title="Currently open on their plate">Open now</th>
                <th className="px-3 py-2 text-right" title="% of assigned tickets that met SLA">SLA %</th>
                <th className="px-3 py-2 text-right" title="Average time to first response">First resp</th>
                <th className="px-3 py-2 text-right" title="Avg active resolve time (minus waiting-on-user)">Active resolve</th>
                <th className="px-3 py-2 text-right" title="First Contact Resolution %">FCR</th>
                <th className="px-3 py-2 text-right" title="Average customer satisfaction (/5)">CSAT</th>
                <th className="px-3 py-2 text-right" title="% of resolved tickets that were later reopened">Reopen</th>
                <th className="px-3 py-2 text-right" title="Total labour minutes logged">Labour (h)</th>
                <th className="px-3 py-2"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {q.isLoading && (
                <tr><td colSpan={12} className="p-8 text-center text-ink-300">Loading…</td></tr>
              )}
              {!q.isLoading && rows.length === 0 && (
                <tr><td colSpan={12} className="p-8 text-center text-ink-300">No technicians in this view.</td></tr>
              )}
              {rows.map((r) => (
                <tr key={r.id}
                    className="cursor-pointer hover:bg-slate-50/60"
                    onClick={() => setPicked(r)}>
                  <td className="px-3 py-2">
                    <div className="flex items-center gap-2">
                      <PresenceDot p={r.presence}/>
                      <div>
                        <div className="font-semibold text-ink-50">{r.fullName}</div>
                        <div className="text-[10px] text-ink-300">{r.role.replace('_',' ')}</div>
                      </div>
                    </div>
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{r.volume.assigned}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.volume.resolved}</td>
                  <td className="px-3 py-2 text-right font-mono">
                    {r.volume.openNow > 10 ? <span className="text-rose-600 font-semibold">{r.volume.openNow}</span> : r.volume.openNow}
                  </td>
                  <td className="px-3 py-2 text-right font-mono">{pct(r.sla.compliancePct, 90)}</td>
                  <td className="px-3 py-2 text-right font-mono">{fmtMinutes(r.speed.avgFirstResponseMinutes)}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.speed.avgActiveResolveHours != null ? `${r.speed.avgActiveResolveHours}h` : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono">{pct(r.quality.fcrPct, 60)}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.quality.csatAvg != null ? `${r.quality.csatAvg}★` : '—'}</td>
                  <td className="px-3 py-2 text-right font-mono">{pct(r.quality.reopenPct, 10, true)}</td>
                  <td className="px-3 py-2 text-right font-mono">{r.labourHours || '—'}</td>
                  <td className="px-2 py-2"><ChevronRight size={14} className="text-slate-300"/></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Drill-down panel */}
      {picked && <DetailPanel t={picked} onClose={() => setPicked(null)}/>}
    </>
  );
}

function TeamKpi({ icon, label, value, tone }: { icon: JSX.Element; label: string; value: number | string; tone: string }) {
  const tones: Record<string, string> = {
    slate: 'bg-slate-50 text-slate-600',
    sky: 'bg-sky-50 text-sky-600',
    emerald: 'bg-emerald-50 text-emerald-600',
    rose: 'bg-rose-50 text-rose-600',
    amber: 'bg-amber-50 text-amber-600',
  };
  return (
    <div className="card p-3">
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-ink-300">{label}</span>
        <span className={`flex h-7 w-7 items-center justify-center rounded ${tones[tone]}`}>{icon}</span>
      </div>
      <div className="mt-1 font-display text-2xl font-bold text-ink-50">{value}</div>
    </div>
  );
}

function PresenceDot({ p }: { p: string }) {
  const cls = { AVAILABLE: 'bg-emerald-500', BUSY: 'bg-rose-500', LUNCH: 'bg-amber-400', AWAY: 'bg-slate-400' }[p] ?? 'bg-slate-400';
  const label = { AVAILABLE: 'Available', BUSY: 'Busy', LUNCH: 'Away', AWAY: 'Offline' }[p] ?? 'Offline';
  return <span className={`inline-block h-2 w-2 rounded-full ${cls}`} title={label}/>;
}

/** Colour a percentage green if above target, amber if close, red if far off.
 *  Pass inverted=true for "lower is better" metrics like reopen rate. */
function pct(value: number | null, target: number, inverted = false): JSX.Element {
  if (value == null) return <span className="text-ink-300">—</span>;
  const good = inverted ? value <= target : value >= target;
  const warn = inverted ? value <= target * 1.5 : value >= target * 0.8;
  const cls = good ? 'text-emerald-600' : warn ? 'text-amber-600' : 'text-rose-600';
  return <span className={cls}>{value}%</span>;
}
function fmtMinutes(m: number | null): string {
  if (m == null) return '—';
  if (m < 60) return `${m}m`;
  const h = Math.floor(m / 60), r = m % 60;
  return r ? `${h}h ${r}m` : `${h}h`;
}

function DetailPanel({ t, onClose }: { t: TechKpi; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-40 flex items-center justify-center bg-black/40 p-4" onClick={onClose}>
      <div className="w-full max-w-xl rounded-xl bg-white p-6 shadow-2xl" onClick={e => e.stopPropagation()}>
        <div className="flex items-start justify-between">
          <div>
            <div className="flex items-center gap-2">
              <PresenceDot p={t.presence}/>
              <h3 className="text-base font-semibold text-ink-50">{t.fullName}</h3>
            </div>
            <div className="mt-0.5 text-xs text-ink-300">{t.role.replace('_',' ')} · {t.email}</div>
          </div>
          <button onClick={onClose} className="text-ink-300 hover:text-ink-50">×</button>
        </div>

        <div className="mt-5 grid grid-cols-2 gap-3">
          <Section icon={<Activity size={14}/>} title="Volume">
            <Row label="Tickets assigned" v={t.volume.assigned}/>
            <Row label="Tickets resolved" v={t.volume.resolved}/>
            <Row label="Currently on plate" v={t.volume.openNow}/>
          </Section>
          <Section icon={<Target size={14}/>} title="SLA">
            <Row label="Compliance" v={t.sla.compliancePct != null ? `${t.sla.compliancePct}%` : '—'}/>
            <Row label="Breaches" v={t.sla.breaches}/>
          </Section>
          <Section icon={<Clock size={14}/>} title="Speed">
            <Row label="Avg first response" v={fmtMinutes(t.speed.avgFirstResponseMinutes)}/>
            <Row label="Avg active resolve" v={t.speed.avgActiveResolveHours != null ? `${t.speed.avgActiveResolveHours}h` : '—'}/>
          </Section>
          <Section icon={<Trophy size={14}/>} title="Quality">
            <Row label="First Contact Resolution" v={t.quality.fcrPct != null ? `${t.quality.fcrPct}%` : '—'}/>
            <Row label="CSAT (out of 5)"          v={t.quality.csatAvg != null ? `${t.quality.csatAvg}★` : '—'}/>
            <Row label="Reopen rate"              v={t.quality.reopenPct != null ? `${t.quality.reopenPct}%` : '—'}/>
          </Section>
          <Section icon={<Timer size={14}/>} title="Effort">
            <Row label="Labour logged" v={`${t.labourHours}h`}/>
          </Section>
        </div>
      </div>
    </div>
  );
}
function Section({ icon, title, children }: { icon: JSX.Element; title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-ink-300">{icon} {title}</div>
      <dl className="space-y-1 text-xs">{children}</dl>
    </div>
  );
}
function Row({ label, v }: { label: string; v: string | number }) {
  return (
    <div className="flex justify-between gap-2">
      <dt className="text-ink-300">{label}</dt>
      <dd className="font-mono text-ink-50">{v}</dd>
    </div>
  );
}
