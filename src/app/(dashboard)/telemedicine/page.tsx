import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { TelemedicineWorkspace } from "@/components/TelemedicineWorkspace";

export const dynamic = "force-dynamic";

export default async function TelemedicinePage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "consultations:read")) {
    return <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">Access denied.</div>;
  }
  return (
    <TelemedicineWorkspace
      canSchedule={hasPermission(user.role, "appointments:write")}
      canConduct={hasPermission(user.role, "consultations:write")}
    />
  );
}
