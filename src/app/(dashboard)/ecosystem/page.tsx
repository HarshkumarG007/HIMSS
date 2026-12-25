import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { EcosystemWorkspace } from "@/components/EcosystemWorkspace";

export const dynamic = "force-dynamic";

export default async function EcosystemPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (
    !hasPermission(user.role, "rural:referrals_manage") &&
    !hasPermission(user.role, "incidents:report") &&
    !hasPermission(user.role, "sharing:manage")
  ) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied. Requires rural referral, safety incident, or sharing permissions.
      </div>
    );
  }
  return <EcosystemWorkspace />;
}
