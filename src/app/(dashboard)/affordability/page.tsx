import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { AffordabilityWorkspace } from "@/components/AffordabilityWorkspace";

export const dynamic = "force-dynamic";

export default async function AffordabilityPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "affordability:manage") && !hasPermission(user.role, "pharmacy:read")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied. Requires affordability or pharmacy read permissions.
      </div>
    );
  }
  return <AffordabilityWorkspace />;
}
