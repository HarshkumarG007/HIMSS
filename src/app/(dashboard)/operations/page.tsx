import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { HospitalOpsWorkspace } from "@/components/HospitalOpsWorkspace";

export const dynamic = "force-dynamic";

export default async function HospitalOpsPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "wards:read")) {
    return <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">Access denied.</div>;
  }
  return <HospitalOpsWorkspace canManage={hasPermission(user.role, "wards:manage")} />;
}
