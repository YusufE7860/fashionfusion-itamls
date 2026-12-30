import { useEffect, useMemo, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { PageHeader } from '@/components/PageHeader';
import { useAuth } from '@/store/auth';
import { usePublicApiUrl } from '@/hooks/usePublicApiUrl';
import {
  AlertTriangle, Copy, Download, KeyRound, MonitorSmartphone, PlusCircle, RefreshCw, Trash2, Terminal, Store, Building2,
  FolderOpen, Save, X, Power,
} from 'lucide-react';

type StoreT = { id: string; code: string; name: string };
type Dept   = { id: string; code: string; name: string };
type Token = {
  id: string; token: string; scope: string;
  storeId?: string; departmentId?: string;
  usesRemaining: number; expiresAt?: string; createdAt: string;
  revokedAt?: string; lastUsedAt?: string;
};
type Pc = {
  id: string; name: string; role: string; scope: string;
  storeId?: string; departmentId?: string;
  store?: StoreT;
  department?: Dept | null;
  agentVersion?: string; osVersion?: string; ipAddress?: string;
  lastSeenAt?: string; lastInventoryAt?: string; lastBackupAt?: string;
  agentInstalledAt?: string;
  backupPaths?: string;
  backupPathsList?: string[];
  isActive?: boolean;
  _count?: { runs: number };
};

// Common backup path presets so the operator doesn't have to type from scratch
const PATH_PRESETS: { label: string; path: string; note?: string }[] = [
  { label: 'Desktop',         path: 'C:\\Users\\%USERNAME%\\Desktop' },
  { label: 'Documents',       path: 'C:\\Users\\%USERNAME%\\Documents' },
  { label: 'Downloads',       path: 'C:\\Users\\%USERNAME%\\Downloads' },
  { label: 'POS data folder', path: 'C:\\POS\\Data', note: 'Adjust to your POS software' },
  { label: 'IIS wwwroot',     path: 'C:\\inetpub\\wwwroot' },
  { label: 'SQL backups',     path: 'C:\\Program Files\\Microsoft SQL Server\\MSSQL\\Backup' },
];

type Mode = 'STORE' | 'HQ';

// Same component serves three routes — each one restricts what the user can
// target. /hq/agents → HQ only, /stores/agents → stores only, /admin/agents →
// both. Gate the mode toggle + the PC-list scope filter accordingly so an HQ
// admin never sees store PCs and vice versa.
function restrictFromPath(pathname: string): 'HQ' | 'STORE' | 'BOTH' {
  if (pathname.startsWith('/hq/'))     return 'HQ';
  if (pathname.startsWith('/stores/')) return 'STORE';
  return 'BOTH';
}

export function AgentEnrollment() {
  const qc = useQueryClient();
  const token = useAuth((s) => s.token);
  const hasPerm = useAuth((s) => s.hasPermission);
  const canManage = hasPerm('agents:manage');
  const { pathname } = useLocation();
  const restrict = restrictFromPath(pathname);

  const [mode, setMode] = useState<Mode>(restrict === 'HQ' ? 'HQ' : 'STORE');
  // If the user navigates between pages the mode must snap back to the
  // allowed one; otherwise an operator who was on /stores/agents and picked
  // STORE would still be on STORE after routing to /hq/agents.
  useEffect(() => {
    if (restrict === 'HQ'    && mode !== 'HQ')    setMode('HQ');
    if (restrict === 'STORE' && mode !== 'STORE') setMode('STORE');
  }, [restrict]);  // eslint-disable-line react-hooks/exhaustive-deps
  const stores  = useQuery({ queryKey: ['stores'],       queryFn: () => api.get<StoreT[]>('/stores').then((r) => r.data) });
  const depts   = useQuery({ queryKey: ['departments'],  queryFn: () => api.get<Dept[]>('/departments').then((r) => r.data) });
  const pcs     = useQuery({ queryKey: ['agent-pcs'],    queryFn: () => api.get<Pc[]>('/agents/pcs').then((r) => r.data) });
  const tokens  = useQuery({ queryKey: ['agent-tokens'], queryFn: () => api.get<Token[]>('/agents/enrollment-tokens').then((r) => r.data) });

  const [storeId, setStoreId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [uses, setUses] = useState(5);
  const [hours, setHours] = useState(24);
  const [lastIssued, setLastIssued] = useState<Token | null>(null);
  const [selectedPc, setSelectedPc] = useState<string | null>(null);

  const issue = useMutation({
    mutationFn: () => api.post<Token>('/agents/enrollment-tokens', {
      scope: mode,
      storeId:      mode === 'STORE' ? storeId : undefined,
      departmentId: mode === 'HQ'    ? departmentId : undefined,
      usesRemaining: uses,
      expiresInHours: hours,
    }).then((r) => r.data),
    onSuccess: (t) => { setLastIssued(t); qc.invalidateQueries({ queryKey: ['agent-tokens'] }); },
  });

  const revoke = useMutation({
    mutationFn: (id: string) => api.delete(`/agents/enrollment-tokens/${id}`).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent-tokens'] }),
  });

  // Use the server-configured public URL — not the browser's current origin.
  // An admin who opened the app via LAN IP would otherwise bake that LAN IP
  // into the enrollment command, breaking the agent from stores elsewhere.
  const { apiUrl: apiBase, isConfigured } = usePublicApiUrl();
  const oneLiner = useMemo(() => {
    const tk = lastIssued?.token ?? '<TOKEN>';
    return `iwr ${apiBase}/tools/install-pc.ps1 -UseB | iex; Install-ITAMLSAgent -Token '${tk}' -Api '${apiBase}'`;
  }, [lastIssued, apiBase]);

  function copy(text: string) { navigator.clipboard.writeText(text); }
  function downloadCmd(embedToken?: string) {
    // Bake the token + API URL into the .cmd on the server so the operator
    // just double-clicks it — no manual entry on the PC.
    //
    // Two different URLs are at play here:
    //   - `apiBase`      → embedded in the .cmd so the agent on the target PC
    //                      calls back here over the internet. MUST be the DNS.
    //   - `fetchBase`    → the URL the BROWSER uses to download the .cmd.
    //                      Should be the browser's current origin, otherwise
    //                      an admin on LAN IP would hairpin through the WAN.
    const params = new URLSearchParams();
    if (embedToken) params.set('token', embedToken);
    params.set('api', apiBase);
    const suffix = embedToken ? `-${embedToken}` : '';
    const fetchBase = (api.defaults.baseURL ?? '').replace(/\/$/, '')
      || `${window.location.origin}/api/v1`;
    fetch(`${fetchBase}/tools/install-itamlsagent.cmd?${params.toString()}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.blob())
      .then((b) => {
        const url = URL.createObjectURL(b);
        const a = document.createElement('a');
        a.href = url; a.download = `Install-ITAMLSAgent${suffix}.cmd`; a.click();
      });
  }

  const software = useQuery({
    queryKey: ['pc-software', selectedPc],
    queryFn: () => api.get<any[]>(`/agents/pcs/${selectedPc}/software`).then((r) => r.data),
    enabled: !!selectedPc,
  });

  // --- Backup config modal state ---
  const [backupPc, setBackupPc] = useState<Pc | null>(null);
  const [backupPaths, setBackupPaths] = useState<string[]>([]);
  const [newPath, setNewPath] = useState('');

  const pcDetails = useQuery({
    queryKey: ['pc', backupPc?.id],
    queryFn: () => api.get<Pc>(`/agents/pcs/${backupPc!.id}`).then((r) => r.data),
    enabled: !!backupPc,
  });

  // When PC details load, hydrate the editable list
  useEffect(() => {
    if (pcDetails.data?.backupPathsList) {
      setBackupPaths(pcDetails.data.backupPathsList);
    }
  }, [pcDetails.data]);

  const saveBackupPaths = useMutation({
    mutationFn: () => api.patch(`/agents/pcs/${backupPc!.id}/backup-paths`, { paths: backupPaths }).then((r) => r.data),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ['agent-pcs'] });
      qc.invalidateQueries({ queryKey: ['pc', backupPc?.id] });
      setBackupPc(null);
    },
  });

  const togglePcActive = useMutation({
    mutationFn: ({ pcId, isActive }: { pcId: string; isActive: boolean }) =>
      api.patch(`/agents/pcs/${pcId}/active`, { isActive }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent-pcs'] }),
  });

  const renamePc = useMutation({
    mutationFn: ({ pcId, name }: { pcId: string; name: string }) =>
      api.patch(`/agents/pcs/${pcId}/name`, { name }).then((r) => r.data),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['agent-pcs'] }),
  });

  // Click-to-rename: inline prompt. Minimal UX - serious edit needs a modal
  // but this is one line and matches how Active toggle is also one line.
  const handleRename = (pc: { id: string; name: string }) => {
    const entered = window.prompt('Rename PC (1-60 characters)', pc.name);
    if (entered == null) return;
    const trimmed = entered.trim();
    if (!trimmed || trimmed === pc.name) return;
    renamePc.mutate(
      { pcId: pc.id, name: trimmed },
      {
        onError: (e: any) => {
          const msg = e?.response?.data?.message ?? e?.message ?? 'Rename failed';
          window.alert(msg);
        },
      },
    );
  };

  const canIssue = mode === 'STORE' ? !!storeId : !!departmentId;

  const [pcTab, setPcTab] = useState<'ALL' | 'STORE' | 'HQ'>(
    restrict === 'HQ' ? 'HQ' : restrict === 'STORE' ? 'STORE' : 'ALL',
  );
  useEffect(() => {
    if (restrict === 'HQ'    && pcTab !== 'HQ')    setPcTab('HQ');
    if (restrict === 'STORE' && pcTab !== 'STORE') setPcTab('STORE');
  }, [restrict]);  // eslint-disable-line react-hooks/exhaustive-deps

  const filteredPcs = useMemo(() => {
    if (!pcs.data) return [];
    // When the route restricts scope, the filter is effectively mandatory —
    // pcTab is also pinned above, so this is belt-and-braces to make sure a
    // stale state never leaks the other scope into the list.
    if (restrict === 'HQ')    return pcs.data.filter((p) => p.scope === 'HQ');
    if (restrict === 'STORE') return pcs.data.filter((p) => p.scope === 'STORE');
    if (pcTab === 'ALL') return pcs.data;
    return pcs.data.filter((p) => p.scope === pcTab);
  }, [pcs.data, pcTab, restrict]);

  return (
    <>
      <PageHeader
        title="PC Agent Enrollment"
        subtitle="Generate a scoped token, run the one-liner on each PC, agents auto-register with inventory + backups"
        actions={
          <button className="btn-ghost" onClick={() => { pcs.refetch(); tokens.refetch(); }}>
            <RefreshCw size={13} />Refresh
          </button>
        }
      />

      {!canManage && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">You can view but not issue tokens.</div>
            <div className="mt-1 text-xs">
              Sign out and back in to refresh your session, or ask an admin to re-run the seed if the <code>agents:manage</code> permission hasn't been applied yet.
            </div>
          </div>
        </div>
      )}

      {!isConfigured && (
        <div className="mb-4 flex items-start gap-3 rounded-lg border border-amber-300 bg-amber-50 p-3 text-sm text-amber-900">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" />
          <div>
            <div className="font-semibold">Public API URL not configured.</div>
            <div className="mt-1 text-xs">
              The server's <code>PUBLIC_API_URL</code> env var isn't set, so the enrollment command below falls back to the URL in your browser bar
              (<code>{apiBase}</code>). If that's a LAN IP, PCs at other stores won't be able to reach it. Set it on the server:
              <code> PUBLIC_API_URL=https://it.ffgsa.co.za:41235/api/v1</code>
            </div>
          </div>
        </div>
      )}

      {/* ---------- Issue token ---------- */}
      <section className="card mb-4 p-4">
        <div className="mb-3 flex items-center gap-2">
          <KeyRound size={16} className="text-brand-600" />
          <h2 className="text-sm font-semibold text-slate-700">Issue a new enrollment token</h2>
        </div>

        {/* Store / HQ toggle — only shown on /admin/agents where both are valid.
            HQ-only and Store-only pages pin the mode and hide this chooser. */}
        {restrict === 'BOTH' && (
          <div className="mb-3 inline-flex rounded-lg border border-ink-500 p-1">
            <button
              className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${mode === 'STORE' ? 'bg-brand-500 text-white' : 'text-ink-200 hover:bg-ink-600'}`}
              onClick={() => setMode('STORE')}>
              <Store size={13} />Store PC
            </button>
            <button
              className={`flex items-center gap-1 rounded-md px-3 py-1.5 text-xs font-medium transition-colors ${mode === 'HQ' ? 'bg-brand-500 text-white' : 'text-ink-200 hover:bg-ink-600'}`}
              onClick={() => setMode('HQ')}>
              <Building2 size={13} />HQ PC
            </button>
          </div>
        )}

        <div className="grid grid-cols-1 gap-3 md:grid-cols-4">
          {mode === 'STORE' ? (
            <div>
              <label className="label">Store</label>
              <select className="field" value={storeId} onChange={(e) => setStoreId(e.target.value)}>
                <option value="">Pick a store…</option>
                {stores.data?.map((s) => <option key={s.id} value={s.id}>{s.code} — {s.name}</option>)}
              </select>
            </div>
          ) : (
            <div>
              <label className="label">HQ Department</label>
              <select className="field" value={departmentId} onChange={(e) => setDepartmentId(e.target.value)}>
                <option value="">Pick a department…</option>
                {depts.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}
              </select>
            </div>
          )}
          <div>
            <label className="label">Uses allowed</label>
            <input type="number" className="field" min={1} max={100}
              value={uses} onChange={(e) => setUses(+e.target.value)} />
          </div>
          <div>
            <label className="label">Expires in (hours)</label>
            <input type="number" className="field" min={1} max={720}
              value={hours} onChange={(e) => setHours(+e.target.value)} />
          </div>
          <div className="flex items-end">
            <button className="btn-primary w-full" disabled={!canIssue || issue.isPending}
              onClick={() => issue.mutate()}>
              <PlusCircle size={14} />{issue.isPending ? 'Issuing…' : 'Issue token'}
            </button>
          </div>
        </div>
        {issue.isError && (
          <div className="mt-2 text-xs text-rose-600">
            {(issue.error as any)?.response?.status === 403
              ? 'Permission denied — see banner above.'
              : ((issue.error as any)?.response?.data?.message ?? 'Failed to issue token')}
          </div>
        )}

        {lastIssued && (
          <div className="mt-4 rounded-lg border border-brand-200 bg-brand-50 p-3">
            <div className="mb-2 flex items-center justify-between">
              <div>
                <div className="text-xs uppercase tracking-wider text-brand-700">Token ({lastIssued.scope})</div>
                <div className="font-mono text-xl font-bold tracking-widest text-ink-50">{lastIssued.token}</div>
                <div className="mt-1 text-[11px] text-ink-300">
                  Uses left: {lastIssued.usesRemaining} · Expires: {lastIssued.expiresAt ? new Date(lastIssued.expiresAt).toLocaleString() : 'never'}
                </div>
              </div>
              <button className="btn-ghost" onClick={() => copy(lastIssued.token)}>
                <Copy size={13} />Copy token
              </button>
            </div>

            <div className="mt-3">
              <div className="mb-1 flex items-center gap-2 text-xs font-medium text-ink-100">
                <Terminal size={12} />PowerShell one-liner (paste into elevated PS on the PC)
              </div>
              <div className="flex items-center gap-2">
                <textarea className="field font-mono text-[11px]" rows={2} readOnly value={oneLiner} />
                <button className="btn-ghost" onClick={() => copy(oneLiner)}><Copy size={13} /></button>
              </div>
            </div>

            <div className="mt-3 flex items-center gap-2 text-xs">
              <button className="btn-primary" onClick={() => downloadCmd(lastIssued.token)}>
                <Download size={12} />Download one-click installer (.cmd)
              </button>
              <span className="text-ink-300">— token + API URL pre-baked, just double-click on the PC</span>
            </div>
          </div>
        )}
      </section>

      {/* ---------- Active tokens ---------- */}
      <section className="card mb-4 p-4">
        <h2 className="mb-3 text-sm font-semibold text-slate-700">Enrollment tokens</h2>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="th text-left">Token</th>
                <th className="th text-left">Scope</th>
                <th className="th text-left">Target</th>
                <th className="th text-right">Uses left</th>
                <th className="th text-left">Expires</th>
                <th className="th text-left">Last used</th>
                <th className="th text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {tokens.data?.map((t) => {
                const store = t.storeId      ? stores.data?.find((s) => s.id === t.storeId) : undefined;
                const dept  = t.departmentId ? depts.data?.find((d) => d.id === t.departmentId) : undefined;
                const dead = t.revokedAt || t.usesRemaining <= 0 || (t.expiresAt && new Date(t.expiresAt) < new Date());
                return (
                  <tr key={t.id} className={dead ? 'text-ink-300' : ''}>
                    <td className="py-2 font-mono text-xs">{t.token}</td>
                    <td className="py-2 text-xs">
                      <span className={`rounded px-2 py-0.5 text-[11px] ${t.scope === 'HQ' ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' : 'bg-sky-50 text-sky-700 ring-1 ring-sky-200'}`}>
                        {t.scope}
                      </span>
                    </td>
                    <td className="py-2 text-xs">
                      {store ? `${store.code} — ${store.name}` : dept ? `HQ / ${dept.name}` : '—'}
                    </td>
                    <td className="py-2 text-right text-xs">{t.usesRemaining}</td>
                    <td className="py-2 text-xs">{t.expiresAt ? new Date(t.expiresAt).toLocaleString() : '—'}</td>
                    <td className="py-2 text-xs">{t.lastUsedAt ? new Date(t.lastUsedAt).toLocaleString() : '—'}</td>
                    <td className="py-2 text-right">
                      {!dead && (
                        <button className="btn-ghost" title="Download one-click installer with this token embedded"
                          onClick={() => downloadCmd(t.token)}>
                          <Download size={12} />.cmd
                        </button>
                      )}
                      {canManage && !dead && (
                        <button className="btn-ghost text-rose-500 ml-1" onClick={() => revoke.mutate(t.id)}>
                          <Trash2 size={12} />Revoke
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
              {tokens.data?.length === 0 && (
                <tr><td colSpan={7} className="py-4 text-center text-xs text-ink-300">No tokens issued yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* ---------- Enrolled PCs ---------- */}
      <section className="card p-4">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <MonitorSmartphone size={16} className="text-brand-600" />
            <h2 className="text-sm font-semibold text-slate-700">Enrolled PCs</h2>
          </div>
          {/* ALL/STORE/HQ tabs are only useful on the admin screen where both
              scopes mix. HQ-only and Store-only pages pin the filter. */}
          {restrict === 'BOTH' && (
            <div className="inline-flex rounded-lg border border-ink-500 p-1 text-xs">
              {(['ALL', 'STORE', 'HQ'] as const).map((t) => (
                <button key={t}
                  className={`rounded-md px-3 py-1 font-medium transition-colors ${pcTab === t ? 'bg-brand-500 text-white' : 'text-ink-200 hover:bg-ink-600'}`}
                  onClick={() => setPcTab(t)}>{t}</button>
              ))}
            </div>
          )}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50">
              <tr>
                <th className="th text-left">Scope</th>
                <th className="th text-left">Location</th>
                <th className="th text-left">PC</th>
                <th className="th text-left">OS</th>
                <th className="th text-left">IP</th>
                <th className="th text-left">Last seen</th>
                <th className="th text-left">Last inventory</th>
                <th className="th text-left">Last backup</th>
                <th className="th text-right">Software</th>
              </tr>
            </thead>
            <tbody>
              {filteredPcs.map((pc) => (
                <tr key={pc.id} className="border-b border-ink-500/20">
                  <td className="py-2">
                    <span className={`rounded px-2 py-0.5 text-[11px] ${pc.scope === 'HQ' ? 'bg-violet-50 text-violet-700 ring-1 ring-violet-200' : 'bg-sky-50 text-sky-700 ring-1 ring-sky-200'}`}>
                      {pc.scope}
                    </span>
                  </td>
                  <td className="py-2 text-xs">
                    {pc.store ? `${pc.store.code} — ${pc.store.name}` : pc.department ? `HQ / ${pc.department.name}` : '—'}
                  </td>
                  <td className="py-2 text-xs font-semibold">
                    <span>{pc.name}</span>
                    {canManage && (
                      <button
                        className="ml-2 align-middle text-xs text-slate-400 hover:text-blue-600"
                        title="Rename this PC"
                        onClick={() => handleRename(pc)}
                      >
                        ✎
                      </button>
                    )}
                  </td>
                  <td className="py-2 text-xs">{pc.osVersion ?? '—'}</td>
                  <td className="py-2 text-xs font-mono">{pc.ipAddress ?? '—'}</td>
                  <td className="py-2 text-xs">{pc.lastSeenAt ? new Date(pc.lastSeenAt).toLocaleString() : '—'}</td>
                  <td className="py-2 text-xs">{pc.lastInventoryAt ? new Date(pc.lastInventoryAt).toLocaleString() : '—'}</td>
                  <td className="py-2 text-xs">{pc.lastBackupAt ? new Date(pc.lastBackupAt).toLocaleString() : '—'}</td>
                  <td className="py-2 text-right">
                    <div className="flex justify-end gap-1">
                      <button className="btn-ghost" title="Configure backup folders"
                        onClick={() => { setBackupPc(pc); setNewPath(''); }}>
                        <FolderOpen size={12} />Backup
                      </button>
                      {canManage && (
                        <button className={`btn-ghost ${pc.isActive === false ? 'text-emerald-600' : 'text-amber-600'}`}
                          title={pc.isActive === false ? 'Enable this PC' : 'Disable this PC'}
                          onClick={() => togglePcActive.mutate({ pcId: pc.id, isActive: !(pc.isActive !== false) })}>
                          <Power size={12} />{pc.isActive === false ? 'Enable' : 'Disable'}
                        </button>
                      )}
                      <button className="btn-ghost" onClick={() => setSelectedPc(pc.id === selectedPc ? null : pc.id)}>
                        {pc.id === selectedPc ? 'Hide' : 'Software'}
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {filteredPcs.length === 0 && (
                <tr><td colSpan={9} className="py-4 text-center text-xs text-ink-300">No PCs enrolled in this scope yet.</td></tr>
              )}
            </tbody>
          </table>
        </div>

        {selectedPc && (
          <div className="mt-4 rounded-lg border border-ink-500 bg-slate-50 p-3">
            <h3 className="mb-2 text-sm font-semibold text-slate-700">Installed software</h3>
            {software.isLoading && <div className="text-xs text-ink-300">Loading…</div>}
            {software.data && (
              <div className="max-h-96 overflow-y-auto">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-slate-100">
                    <tr>
                      <th className="th text-left">Name</th>
                      <th className="th text-left">Version</th>
                      <th className="th text-left">Publisher</th>
                      <th className="th text-left">Source</th>
                    </tr>
                  </thead>
                  <tbody>
                    {software.data.map((s: any) => (
                      <tr key={s.id}>
                        <td className="py-1">{s.name}</td>
                        <td className="py-1 font-mono">{s.version ?? '—'}</td>
                        <td className="py-1">{s.publisher ?? '—'}</td>
                        <td className="py-1">{s.source}</td>
                      </tr>
                    ))}
                    {software.data.length === 0 && (
                      <tr><td colSpan={4} className="py-2 text-center text-ink-300">No inventory reported yet.</td></tr>
                    )}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        )}
      </section>

      {/* ---------- Backup config modal ---------- */}
      {backupPc && (
        <div className="fixed inset-0 z-50 grid place-items-center bg-black/40 p-4">
          <div className="w-full max-w-2xl rounded-xl bg-white p-5 shadow-2xl">
            <div className="mb-3 flex items-start justify-between">
              <div>
                <h3 className="text-base font-semibold text-ink-50">Backup config — {backupPc.name}</h3>
                <p className="text-xs text-ink-300">
                  {backupPc.scope === 'HQ'
                    ? `HQ / ${backupPc.department?.name ?? '—'}`
                    : backupPc.store ? `${backupPc.store.code} — ${backupPc.store.name}` : ''}
                </p>
                <p className="mt-1 text-xs text-ink-300">
                  These folders are zipped and uploaded every day at 02:00. Empty list = nothing gets backed up.
                </p>
              </div>
              <button className="btn-ghost" onClick={() => setBackupPc(null)}><X size={14} /></button>
            </div>

            {pcDetails.isLoading && <div className="text-xs text-ink-300">Loading…</div>}
            {pcDetails.data && (
              <>
                {/* Current paths */}
                <div className="mb-3">
                  <label className="label">Folders to back up</label>
                  {backupPaths.length === 0 ? (
                    <div className="rounded border border-dashed border-ink-500 bg-slate-50 p-3 text-center text-xs text-ink-300">
                      No folders configured yet. Add one below or pick a preset.
                    </div>
                  ) : (
                    <ul className="space-y-1">
                      {backupPaths.map((p, i) => (
                        <li key={i} className="flex items-center gap-2 rounded border border-ink-500 bg-white p-2">
                          <FolderOpen size={12} className="text-ink-300" />
                          <input className="field flex-1 font-mono text-xs" value={p}
                            onChange={(e) => setBackupPaths(backupPaths.map((x, j) => j === i ? e.target.value : x))} />
                          <button className="btn-ghost text-rose-500"
                            onClick={() => setBackupPaths(backupPaths.filter((_, j) => j !== i))}>
                            <Trash2 size={12} />
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>

                {/* Add a custom path */}
                <div className="mb-3">
                  <label className="label">Add a folder path</label>
                  <div className="flex items-center gap-2">
                    <input className="field flex-1 font-mono text-xs"
                      placeholder="e.g. C:\POS\Data"
                      value={newPath}
                      onChange={(e) => setNewPath(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Enter' && newPath.trim()) {
                          setBackupPaths([...backupPaths, newPath.trim()]);
                          setNewPath('');
                        }
                      }} />
                    <button className="btn-primary"
                      disabled={!newPath.trim()}
                      onClick={() => { setBackupPaths([...backupPaths, newPath.trim()]); setNewPath(''); }}>
                      <PlusCircle size={12} />Add
                    </button>
                  </div>
                </div>

                {/* Presets */}
                <div className="mb-4">
                  <label className="label">Quick add</label>
                  <div className="flex flex-wrap gap-1.5">
                    {PATH_PRESETS.map((preset) => {
                      const already = backupPaths.includes(preset.path);
                      return (
                        <button key={preset.path}
                          className={`rounded border px-2 py-1 text-[11px] transition-colors ${
                            already
                              ? 'border-emerald-300 bg-emerald-50 text-emerald-700'
                              : 'border-ink-500 bg-white text-ink-100 hover:border-brand-400 hover:bg-brand-50'
                          }`}
                          disabled={already}
                          title={preset.note ?? preset.path}
                          onClick={() => setBackupPaths([...backupPaths, preset.path])}>
                          {already ? '✓ ' : '+ '}{preset.label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div className="flex items-center justify-between border-t border-ink-500 pt-3">
                  <div className="text-xs text-ink-300">
                    {backupPaths.length} folder{backupPaths.length === 1 ? '' : 's'} configured
                  </div>
                  <div className="flex gap-2">
                    <button className="btn-ghost" onClick={() => setBackupPc(null)}>Cancel</button>
                    <button className="btn-primary" disabled={saveBackupPaths.isPending || !canManage}
                      onClick={() => saveBackupPaths.mutate()}>
                      <Save size={12} />{saveBackupPaths.isPending ? 'Saving…' : 'Save backup config'}
                    </button>
                  </div>
                </div>
                {saveBackupPaths.isError && (
                  <div className="mt-2 text-xs text-rose-600">
                    {(saveBackupPaths.error as any)?.response?.data?.message ?? 'Failed to save'}
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
