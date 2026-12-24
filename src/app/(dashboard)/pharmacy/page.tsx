import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { PharmacyWorkspace } from "@/components/PharmacyWorkspace";

export const dynamic = "force-dynamic";

export default async function PharmacyPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "pharmacy:read")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied: your role ({user.role}) does not have Pharmacy read permissions.
      </div>
    );
  }
  return (
    <PharmacyWorkspace
      canManage={hasPermission(user.role, "pharmacy:manage")}
      canDispense={hasPermission(user.role, "pharmacy:dispense")}
    />
  );
}
