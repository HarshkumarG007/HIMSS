import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { ContinuitySafetyWorkspace } from "@/components/ContinuitySafetyWorkspace";

export const dynamic = "force-dynamic";

export default async function ContinuityPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "clinical:alerts_manage") && !hasPermission(user.role, "continuity:manage")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied. Requires clinical alert or continuity management permissions.
      </div>
    );
  }
  return <ContinuitySafetyWorkspace />;
}
