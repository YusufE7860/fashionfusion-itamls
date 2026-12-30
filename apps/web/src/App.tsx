import { Navigate, Route, Routes } from 'react-router-dom';
import { Layout } from './components/Layout';
import { Login } from './pages/Login';
import { Dashboard } from './pages/Dashboard';
import { AssetsList } from './pages/AssetsList';
import { AssetDetail } from './pages/AssetDetail';
import { StockByLocation } from './pages/StockByLocation';
import { StoresList } from './pages/StoresList';
import { StoreDetail } from './pages/StoreDetail';
import { StoreWizard } from './pages/StoreWizard';
import { GrvList } from './pages/GrvList';
import { IbtList } from './pages/IbtList';
import { PurchaseRequests } from './pages/PurchaseRequests';
import { PurchaseOrders  } from './pages/PurchaseOrders';
import { EquipmentIncidents } from './pages/EquipmentIncidents';
import { Repairs } from './pages/Repairs';
import { Warranties } from './pages/Warranties';
import { Reports } from './pages/Reports';
import { Invoices } from './pages/Invoices';
import { AuditsList } from './pages/AuditsList';
import { AuditDetail } from './pages/AuditDetail';
import { ApiKeys } from './pages/ApiKeys';
// Discovery route removed; file kept in-repo but no longer wired up.
import { Alerts } from './pages/Alerts';
import { Templates } from './pages/Templates';
import { Users } from './pages/Users';
import { TonerDashboard } from './pages/TonerDashboard';
import { Reminders } from './pages/Reminders';
import { Regions } from './pages/Regions';
import { AreaManagers } from './pages/AreaManagers';
import { Rmm } from './pages/Rmm';
import { LiveConnectWindow } from './pages/LiveConnectWindow';
import { SignageDevices } from './pages/SignageDevices';
import { SignageVideos } from './pages/SignageVideos';
import { SignagePlaylists } from './pages/SignagePlaylists';
import { SignageInstall } from './pages/SignageInstall';
import { SignageDeviceDetail } from './pages/SignageDeviceDetail';
import { TonerTypes } from './pages/TonerTypes';
import { TonerPlan } from './pages/TonerPlan';
import { TonerOrders } from './pages/TonerOrders';
import { TonerOrderDetail } from './pages/TonerOrderDetail';
import { Skus } from './pages/Skus';
import { Security } from './pages/Security';
// AssetsImport route removed; file kept in-repo but no longer wired up.
import { ActivityLog } from './pages/ActivityLog';
import { Software } from './pages/Software';
import { Updates } from './pages/Updates';
import { StoreBackups } from './pages/StoreBackups';
import { Mikrotik } from './pages/Mikrotik';
import { AgentEnrollment } from './pages/AgentEnrollment';
import { PinPads } from './pages/PinPads';
import { HqAssets } from './pages/HqAssets';
import { Departments } from './pages/Departments';
import { Dvrs } from './pages/Dvrs';
import { HelpdeskQueue } from './pages/HelpdeskQueue';
import { HelpdeskNew } from './pages/HelpdeskNew';
import { HelpdeskDetail } from './pages/HelpdeskDetail';
import { HelpdeskReports } from './pages/HelpdeskReports';
import { HelpdeskAdmin } from './pages/HelpdeskAdmin';
import { HelpdeskBusinessHours } from './pages/HelpdeskBusinessHours';
import { HelpdeskAnalytics } from './pages/HelpdeskAnalytics';
import { HelpdeskTechKpis } from './pages/HelpdeskTechKpis';
import { HelpdeskAudit } from './pages/HelpdeskAudit';
import { HelpdeskExports } from './pages/HelpdeskExports';
import { HelpdeskImport } from './pages/HelpdeskImport';
import { HelpdeskOnCall } from './pages/HelpdeskOnCall';
import { KnowledgeBase } from './pages/KnowledgeBase';
import { PublicStatus } from './pages/PublicStatus';
import { PortalRoot } from './pages/Portal';
import { ForgotPassword } from './pages/ForgotPassword';
import { ResetPassword  } from './pages/ResetPassword';
import { useAuth } from './store/auth';
import { usePushNotifications } from './hooks/usePushNotifications';
import { useIdleTimeout } from './hooks/useIdleTimeout';

// Roles that live entirely inside the Store Portal. They are redirected
// there on login and bounced off any admin-app route they try to reach.
const PORTAL_ONLY_ROLES = ['STORE_MANAGER', 'AREA_MANAGER'];

function Protected({ children }: { children: JSX.Element }) {
  const token = useAuth((s) => s.token);
  const user  = useAuth((s) => s.user);
  if (!token) return <Navigate to="/login" replace />;
  // Store Managers + Area Managers can only see the portal.
  if (user && PORTAL_ONLY_ROLES.includes(user.role?.toUpperCase())) {
    return <Navigate to="/portal" replace />;
  }
  return children;
}

// Separate guard for the portal routes so admins / technicians don't
// accidentally land here and see a view scoped to a store they don't own.
function PortalGuard({ children }: { children: JSX.Element }) {
  const token = useAuth((s) => s.token);
  const user  = useAuth((s) => s.user);
  if (!token) return <Navigate to="/login" replace />;
  if (!user || !PORTAL_ONLY_ROLES.includes(user.role?.toUpperCase())) {
    return <Navigate to="/" replace />;
  }
  return children;
}

export function App() {
  // Tech-only Web Push subscription; no-op for store/portal users.
  usePushNotifications();
  // Signs the user out after 30 minutes of no activity.
  useIdleTimeout();
  return (
    <Routes>
      <Route path="/login" element={<Login />} />
      <Route path="/forgot-password" element={<ForgotPassword />} />
      <Route path="/reset-password"  element={<ResetPassword  />} />
      <Route path="/status" element={<PublicStatus />} />

      {/* Store portal - separate tree, no admin Layout, role-gated. */}
      <Route path="/portal/*" element={<PortalGuard><PortalRoot /></PortalGuard>} />

      {/* Live Connect pops out in its own borderless window via window.open,
          sibling to the admin Layout so it has no nav chrome, side bar or
          header - just the remote-desktop surface edge-to-edge. */}
      <Route
        path="/live-connect/:pcId"
        element={
          <Protected>
            <LiveConnectWindow />
          </Protected>
        }
      />

      <Route
        path="/"
        element={
          <Protected>
            <Layout />
          </Protected>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="assets" element={<AssetsList />} />
        <Route path="assets/:id" element={<AssetDetail />} />
        <Route path="stock" element={<StockByLocation />} />
        <Route path="stores" element={<StoresList />} />
        <Route path="stores/wizard" element={<StoreWizard />} />
        <Route path="stores/:id" element={<StoreDetail />} />
        <Route path="grv" element={<GrvList />} />
        <Route path="ibt" element={<IbtList />} />
        <Route path="procurement" element={<PurchaseRequests />} />
        <Route path="procurement/pos" element={<PurchaseOrders />} />
        <Route path="incidents" element={<EquipmentIncidents />} />
        <Route path="invoices" element={<Invoices />} />
        <Route path="repairs" element={<Repairs />} />
        <Route path="warranties" element={<Warranties />} />
        <Route path="audits" element={<AuditsList />} />
        <Route path="audits/:id" element={<AuditDetail />} />
        <Route path="reports" element={<Reports />} />
        {/* Discovery module removed per operator request — no live scanning
            use case. Leave the Discovery.tsx page in-repo for now; just stop
            routing to it so the sidebar/menu don't surface it. */}
        <Route path="alerts" element={<Alerts />} />
        <Route path="admin/templates" element={<Templates />} />
        <Route path="admin/users" element={<Users />} />
        <Route path="admin/api-keys" element={<ApiKeys />} />
        <Route path="toner" element={<TonerDashboard />} />
        <Route path="reminders" element={<Reminders />} />
        <Route path="regions" element={<Regions />} />
        <Route path="area-managers" element={<AreaManagers />} />
        <Route path="rmm" element={<Rmm />} />
        <Route path="signage/devices" element={<SignageDevices />} />
        <Route path="signage/videos" element={<SignageVideos />} />
        <Route path="signage/playlists" element={<SignagePlaylists />} />
        <Route path="signage/install" element={<SignageInstall />} />
        <Route path="signage/devices/:id" element={<SignageDeviceDetail />} />
        <Route path="toner/types" element={<TonerTypes />} />
        <Route path="toner/plan" element={<TonerPlan />} />
        <Route path="toner/orders" element={<TonerOrders />} />
        <Route path="toner/orders/:id" element={<TonerOrderDetail />} />
        <Route path="admin/skus" element={<Skus />} />
        <Route path="admin/security" element={<Security />} />
        <Route path="admin/activity" element={<ActivityLog />} />
        {/* Bulk Import removed per operator request — assets are added one at
            a time or via the enrolled-agent inventory feed. */}
        <Route path="software" element={<Software />} />
        <Route path="admin/updates" element={<Updates />} />
        <Route path="stores/:id/backups" element={<StoreBackups />} />
        <Route path="mikrotik" element={<Mikrotik />} />
        <Route path="admin/agents"  element={<AgentEnrollment />} />
        <Route path="stores/agents" element={<AgentEnrollment />} />
        <Route path="hq/agents"     element={<AgentEnrollment />} />
        <Route path="stores/pinpads" element={<PinPads />} />
        <Route path="hq"             element={<HqAssets />} />
        <Route path="admin/departments" element={<Departments />} />
        <Route path="hq/departments"    element={<Departments />} />
        <Route path="stores/dvrs"       element={<Dvrs />} />
        <Route path="helpdesk"                element={<HelpdeskQueue />} />
        <Route path="helpdesk/new"            element={<HelpdeskNew />} />
        <Route path="helpdesk/tickets/:id"    element={<HelpdeskDetail />} />
        <Route path="helpdesk/reports"        element={<HelpdeskReports />} />
        <Route path="helpdesk/admin"          element={<HelpdeskAdmin />} />
        <Route path="helpdesk/business-hours" element={<HelpdeskBusinessHours />} />
        <Route path="helpdesk/analytics"      element={<HelpdeskAnalytics />} />
        <Route path="helpdesk/tech-kpis"      element={<HelpdeskTechKpis />} />
        <Route path="helpdesk/audit"          element={<HelpdeskAudit />} />
        <Route path="helpdesk/exports"        element={<HelpdeskExports />} />
        <Route path="helpdesk/import"         element={<HelpdeskImport />} />
        <Route path="helpdesk/oncall"         element={<HelpdeskOnCall />} />
        <Route path="helpdesk/kb"             element={<KnowledgeBase />} />
        <Route path="helpdesk/kb/:slug"       element={<KnowledgeBase />} />
      </Route>
    </Routes>
  );
}
