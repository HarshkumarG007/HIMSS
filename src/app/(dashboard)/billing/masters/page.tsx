import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { BillingMastersWorkspace } from "@/components/BillingMastersWorkspace";

export const dynamic = "force-dynamic";

export default async function BillingMastersPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "billing:read")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied: your role ({user.role}) does not have Billing read permissions.
      </div>
    );
  }
  return (
    <BillingMastersWorkspace
      canWrite={hasPermission(user.role, "billing:write")}
      canCash={hasPermission(user.role, "payments:record")}
    />
  );
}
