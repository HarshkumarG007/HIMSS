import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { LabWorkspace } from "@/components/LabWorkspace";

export const dynamic = "force-dynamic";

export default async function LabPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "lab:read")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied: your role ({user.role}) does not have Laboratory read permissions.
      </div>
    );
  }
  return (
    <LabWorkspace
      canOrder={hasPermission(user.role, "lab:order")}
      canManage={hasPermission(user.role, "lab:manage")}
      canAckCritical={hasPermission(user.role, "lab:critical_ack")}
    />
  );
}
