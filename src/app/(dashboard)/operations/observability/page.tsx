import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { ObservabilityWorkspace } from "@/components/ObservabilityWorkspace";

export const dynamic = "force-dynamic";

export default async function ObservabilityPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  return (
    <ObservabilityWorkspace
      canMetrics={hasPermission(user.role, "audit:read")}
      canOutbox={hasPermission(user.role, "outbox:manage")}
      canActionBoard={hasPermission(user.role, "reports:read")}
    />
  );
}
