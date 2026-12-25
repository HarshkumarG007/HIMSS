import { redirect } from "next/navigation";
import { getCurrentUser } from "@/lib/auth";
import { hasPermission } from "@/lib/rbac";
import { AiStudioWorkspace } from "@/components/AiStudioWorkspace";

export const dynamic = "force-dynamic";

export default async function AiStudioPage() {
  const user = await getCurrentUser();
  if (!user) redirect("/login");
  if (!hasPermission(user.role, "ai:clinical_assist") && !hasPermission(user.role, "ai:ops_assist")) {
    return (
      <div className="rounded-xl border border-red-200 bg-red-50 p-6 text-sm text-red-900">
        Access denied. AI Studio requires clinical or operational assist permissions.
      </div>
    );
  }
  return <AiStudioWorkspace />;
}
