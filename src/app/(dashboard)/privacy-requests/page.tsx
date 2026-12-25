import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { PrivacyGovernanceWorkspace } from "@/components/PrivacyGovernanceWorkspace";

export const dynamic = "force-dynamic";

export default async function PrivacyRequestsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  const canDpdp = hasPermission(user.role, "dpdp:requests_manage");
  const canBreakGlass = hasPermission(user.role, "hic:mh_grant_manage");
  if (!canDpdp && !canBreakGlass) redirect("/dashboard");
  return (
    <PrivacyGovernanceWorkspace
      canDpdp={canDpdp}
      canBreakGlass={canBreakGlass}
      currentUserId={user.id}
    />
  );
}
