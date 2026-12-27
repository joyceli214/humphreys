import { useAuth } from "@/lib/auth/auth-context";
import { WorkOrderDraftsSection } from "@/components/work-order-drafts-section";

export default function WorkOrderDraftsPage() {
  const { hasPermission } = useAuth();

  if (!hasPermission("work_orders:update")) {
    return <p className="text-sm text-muted-foreground">You do not have permission to manage work order drafts.</p>;
  }

  return (
    <section className="min-w-0 space-y-4">
      <div>
        <h1 className="text-2xl font-semibold">Work Order Drafts</h1>
        <p className="text-sm text-muted-foreground">Drafts shown in the Draft ▾ menu of work order editors.</p>
      </div>
      <WorkOrderDraftsSection />
    </section>
  );
}
