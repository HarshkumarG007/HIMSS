import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { FollowUpsWorkspace } from "@/components/FollowUpsWorkspace";

export const dynamic = "force-dynamic";

export default async function FollowUpsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "followups:manage") && !hasPermission(user.role, "abdm:consent_manage")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied. Requires follow-up or ABDM consent management permissions.
      </div>
    );
  }
  return <FollowUpsWorkspace />;
}
