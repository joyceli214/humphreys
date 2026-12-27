import { lazy, Suspense } from "react";
import { Navigate, Route, Routes } from "react-router-dom";
import { useAuth } from "@/lib/auth/auth-context";
import { firstReadableRoute } from "@/lib/auth/authorization";
import { ProtectedShell } from "@/components/layout/protected-shell";
import LoginPage from "@/pages/login-page";
import WorkOrdersPage from "@/pages/work-orders-page";
import WorkOrderCreatePage from "@/pages/work-order-create-page";
import WorkOrderDetailPage from "@/pages/work-order-detail-page";
import PartsPurchaseRequestsPage from "@/pages/parts-purchase-requests-page";
import UsersPage from "@/pages/users-page";
import RolesPage from "@/pages/roles-page";
import AdminDashboardPage from "@/pages/admin-dashboard-page";
import DropdownManagementPage from "@/pages/dropdown-management-page";
import EmailCommonContactsPage from "@/pages/email-common-contacts-page";
import EmailTemplatesPage from "@/pages/email-templates-page";
import WorkOrderDraftsPage from "@/pages/work-order-drafts-page";
import AISettingsPage from "@/pages/ai-settings-page";
import WorkOrderLayoutPage from "@/pages/work-order-layout-page";
import { AIToolsGuard } from "@/components/ai-tools/ai-tools-guard";
import { AI_TOOLS_PATH } from "@/lib/ai-tools/access";

// Management (/ai-tools) loads as its own chunk: it only opens in the split pane
// or pop-out, and keeps the main bundle under the PWA precache size limit.
const AIToolsPage = lazy(() => import("@/pages/ai-tools-page"));

function HomeRedirect() {
  const { loading, scope } = useAuth();
  if (loading) return null;
  return <Navigate to={firstReadableRoute(scope)} replace />;
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<HomeRedirect />} />
      <Route path="/login" element={<LoginPage />} />
      <Route
        path="/dashboard"
        element={
          <ProtectedShell>
            <AdminDashboardPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-orders"
        element={
          <ProtectedShell>
            <WorkOrdersPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-orders/create"
        element={
          <ProtectedShell>
            <WorkOrderCreatePage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-orders/new"
        element={
          <ProtectedShell>
            <WorkOrderCreatePage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-orders/:referenceId"
        element={
          <ProtectedShell>
            <WorkOrderDetailPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-order-layout"
        element={
          <ProtectedShell>
            <WorkOrderLayoutPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/parts-purchase-requests"
        element={
          <ProtectedShell>
            <PartsPurchaseRequestsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/users"
        element={
          <ProtectedShell>
            <UsersPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/roles"
        element={
          <ProtectedShell>
            <RolesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/dropdown-management"
        element={
          <ProtectedShell>
            <DropdownManagementPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/email-common-contacts"
        element={
          <ProtectedShell>
            <EmailCommonContactsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/email-templates"
        element={
          <ProtectedShell>
            <EmailTemplatesPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/work-order-drafts"
        element={
          <ProtectedShell>
            <WorkOrderDraftsPage />
          </ProtectedShell>
        }
      />
      <Route
        path="/ai-settings"
        element={
          <ProtectedShell>
            <AISettingsPage />
          </ProtectedShell>
        }
      />
      <Route
        path={AI_TOOLS_PATH}
        element={
          <AIToolsGuard>
            <Suspense fallback={<p className="p-6 text-sm text-neutral-500">Loading Management…</p>}>
              <AIToolsPage />
            </Suspense>
          </AIToolsGuard>
        }
      />
      <Route path="*" element={<Navigate to="/" replace />} />
    </Routes>
  );
}
